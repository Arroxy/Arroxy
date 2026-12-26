// The profile and what a paste changes from it, in two shapes: the add bar's
// profile card beside its download tiles (`card`), the picker over the
// Remember box; or a settings line, as Watch's, the profile with the
// Remember box beside it and a line under it saying why it applies
// (`SiteProfile.tsx`). Either then shows only what the paste changes from
// the profile, each value a link that opens its options and the way back,
// then Save ▾. The profile's picker
// holds the one-time changes beside the profiles: the quick settings as
// rows of pills, the subtitles' with every language to tick under them,
// Reset all, Save and All choices…, which opens every choice
// in the side pane. A change is the paste's own (its adds' layer, or the
// draft the next look-up takes), so it goes once the paste is downloaded;
// picking the profile's own value is no change at all. What the profile
// gives each choice is the core's, from the plan of the paste, or of the
// draft alone before any link.
import { type ReactNode, useState } from "react";
import {
  Captions,
  Check,
  ChevronDown,
  Clapperboard,
  Folder,
  FolderOpen,
  Gauge,
  type LucideIcon,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { codeKey } from "@arroxy/client/text";
import { offChoice } from "@arroxy/contract/areas";
import { choiceGroups, offeredValues, quickSettings } from "@arroxy/client/choices";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { type Coded, useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useValueText } from "@/screens/choices/words";
import { folderPlaces, placeValue, useFolderChooser } from "@/screens/choices/FolderField";
import { LanguageField } from "@/screens/choices/LanguageField";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { ProfileSwitcher } from "@/screens/profiles/ProfileSwitcher";
import { type Action, type Plan, useOffParts, useStore } from "@/store";
import {
  type Draft,
  givenOf,
  isAccepted,
  type Key,
  subtitleModes,
  withSubtitles,
} from "@/view/choices";
import { profileGives } from "@/view/paste";
import { activeProfileOf, profileName } from "@/view/profile";
import type { LineId, PasteSite, ProfileLine } from "@/view/siteProfile";
import { PerSitePicker, ProfileWhy, useChip, useScope, useYours } from "./SiteProfile";

type Choices = Plan["planned"][number]["choices"];
type Resolved = {
  readonly value?: unknown;
  readonly layer?: string;
  readonly source?: string;
  readonly inactive?: unknown;
  readonly beneath?: { readonly value?: unknown };
  readonly subtitles?: Got & { readonly beneath?: Got };
};
/** What the subtitles come to, as the core says it: `off`, or their languages. */
type Got = { readonly value: unknown; readonly layer: string };

const icons: { readonly [k: string]: LucideIcon } = {
  kind: Clapperboard,
  "quality.height": Gauge,
  "subtitles.languages": Captions,
  folder: Folder,
};
// Every choice the editor lists, in its order: the order the line names a paste's other changes in.
const editorOrder: ReadonlyArray<Key> = choiceGroups.flatMap((g) => g.keys);
// A link's item or list is that link's own answer, a list's entries, how many and their order
// are the list's own, picked in its pane, and `*` makes the paste ask: none is a change from
// the profile.
const notChanges = new Set<string>(["*", "itemOrList", "profile", "entries", "howMany", "order"]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether the paste sets `key` itself: a question it answered as asked
 * (`accepted`) gives way to the layers below, so it changes nothing.
 */
const sets = (values: Draft, key: string) =>
  Object.hasOwn(values, key) && !isAccepted((values as { readonly [k: string]: unknown })[key]);

/** One choice as the line and the picker show it. */
type Setting = {
  readonly key: Key;
  readonly name: string;
  /** The paste sets it. */
  readonly own: boolean;
  /** Its value now: the paste's, else the profile's; undefined while the core hasn't said. */
  readonly value: unknown;
  /** Its value in words, standing alone. */
  readonly text: string;
  /** What it offers, its value among them. */
  readonly options: ReadonlyArray<unknown>;
  readonly optionText: (v: unknown) => string;
  /** The paste's choices with `v` picked: none for it where `v` is what every link's profile gives. */
  readonly pick: (v: unknown) => Draft;
  /** The paste's choices without it. */
  readonly reset: () => Draft;
};

/** `values` without `key`, the rest kept. */
const without = (values: Draft, key: string): Draft => {
  const next: Record<string, unknown> = { ...values };
  delete next[key];
  return next as Draft;
};

/**
 * Each quick setting, then each other choice the paste sets, with what the
 * profile gives it beneath the paste (`resolved`, `varied`).
 */
function useSettings(
  values: Draft,
  resolved: Choices | undefined,
  folders: number,
  varied: ((key: string) => boolean) | undefined,
) {
  const x = useText();
  const off = useOffParts();
  const valueText = useValueText();
  const places = folderPlaces(x.name.places).map(placeValue);
  const choices = (resolved ?? {}) as { readonly [k: string]: Resolved | undefined };
  const kind =
    (values as Draft & { readonly kind?: unknown }).kind ?? givenOf(choices["kind"])?.value;
  const setting = (key: Key): Setting => {
    const r = givenOf(choices[key]);
    // Arroxy's own value that doesn't act reads as the core's reason, where it gives one.
    const inactive = r === undefined ? choices[key]?.inactive : undefined;
    // The subtitles read what the core says comes of every choice about them,
    // none as the empty list that turns them off.
    const got = key === "subtitles.languages" ? choices[key]?.subtitles : undefined;
    const read = (v: unknown) => (v === "off" ? [] : v);
    // What the profile gives it: beneath the paste's own value, where the plan has it.
    const given = got ?? r;
    const profiles = profileGives(key, choices);
    const mine = (values as { readonly [k: string]: unknown })[key];
    // The profile's own value is no change, as after an Update made it the profile's,
    // unless another link's profile gives another.
    const unchanged = (v: unknown) => same(v, profiles) && varied?.(key) !== true;
    const own = sets(values, key) && !(given !== undefined && unchanged(mine));
    // Languages picked where a switch leaves subtitles off read as the core says, once it has read them.
    const seen = got !== undefined && same(mine, choices[key]?.value) ? read(got.value) : mine;
    // A value just taken back reads as the profile's at once: the core's last answer still has it.
    const value = own ? seen : (profiles ?? read(given?.value));
    const offered =
      key === "folder"
        ? places
        : key === "subtitles.languages"
          ? subtitleModes(kind)
          : offeredValues(key).filter((v) => !offChoice(off, key, v));
    const all = [...offered, "ask"];
    const options = value === undefined || all.some((o) => same(o, value)) ? all : [value, ...all];
    const name = x.t(codeKey("value", `ChoiceKey.${key}`), { defaultValue: key });
    const bare = (v: unknown) => valueText.bare(key, v as never);
    // Links that save to different folders: how many, rather than the first one's.
    const several = key === "folder" && !own && folders > 1;
    return {
      key,
      name,
      own,
      value,
      text: several
        ? x.t("switcher.savesMany", { count: folders })
        : value === undefined
          ? inactive === undefined
            ? "…"
            : x.code("inactive", inactive as Coded)
          : standalone(key, value, bare(value), name),
      options,
      optionText: bare,
      pick: (v) => {
        const next =
          key === "subtitles.languages"
            ? withSubtitles(values, v)
            : ({ ...values, [key]: v } as Draft);
        return unchanged(v) ? without(next, key) : next;
      },
      reset: () => without(values, key),
    };
  };
  // A quick setting's words stand alone; any other names its choice.
  const standalone = (key: Key, v: unknown, text: string, name: string) => {
    if (key === "quality.height" && typeof v === "number") return x.t("add.line.height", { n: v });
    if (key === "subtitles.languages" && Array.isArray(v))
      return v.length
        ? x.t("add.line.subtitles", { languages: text })
        : x.t("add.line.noSubtitles");
    return quickSettings.includes(key) ? text : x.t("add.line.other", { name, value: text });
  };
  const others = editorOrder
    .filter((k) => !quickSettings.includes(k) && !notChanges.has(k) && sets(values, k))
    .map(setting)
    .filter((r) => r.own);
  // A quick setting `resolved` lacks doesn't act here and has no value
  // someone set: it isn't offered, as a question hides one its answer
  // doesn't make act. No subtitle languages read as none.
  const offered = (k: Key) =>
    resolved === undefined ||
    k === "subtitles.languages" ||
    choices[k] !== undefined ||
    sets(values, k);
  return { quick: quickSettings.filter(offered).map(setting), others };
}

/**
 * The settings line. `values`: the paste's own choices, else the next
 * look-up's draft; `resolved`: what they resolve to over the profile, the
 * paste's first download's, else the draft's alone, a choice it lacks not
 * acting on them, as a plan leaves out one with no value that doesn't act; `saves`: the save
 * offers the core put on the plan of the same.
 */
export function QuickSettings({
  values,
  onChange,
  resolved,
  varied,
  folders,
  saves,
  downloads,
  profile,
  onAllChoices,
  onPicker,
  saving,
  card,
}: {
  /**
   * The add bar's profile card, beside its download tile and as tall: the
   * picker, then a line of what the paste changes, with no chip; why its
   * links get the profile is the caller's to place (`ProfileWhy`).  Else the
   * settings line, with that under it.
   */
  card?: boolean;
  /** Hears the picker, or the line's list of languages, open and close: each shows what the profile gives. */
  onPicker: (open: boolean) => void;
  values: Draft;
  onChange: (v: Draft) => void;
  resolved: Choices | undefined;
  /** Whether the profiles of the paste's links give a choice different values (`pasteVaried`). */
  varied?: ((key: string) => boolean) | undefined;
  /** How many folders the paste's links save to, each once. */
  folders: number;
  saves: ReadonlyArray<Action>;
  /** Which downloads Save's changes reach (`SaveOffer`). */
  downloads: number | "list";
  /**
   * The paste's profile as the core planned its links (`line`), and what
   * the picker and the line under it write: a profile for this paste's
   * downloads (`onPick`), the way back to what its links get (`onBack`), the
   * picked one for a line of the list (`onKeep`), a site's own (`onSite`).
   */
  profile: {
    readonly line: ProfileLine;
    /** Where the one pasted page's media is embedded from, when it is. */
    readonly embeddedFrom?:
      | { readonly host: string; readonly entryWord: string; readonly page: string }
      | undefined;
    readonly onPick: (profile: string) => void;
    readonly onBack: () => void;
    readonly onKeep: (id: LineId) => void;
    readonly onSite: (site: PasteSite, profile: string | null) => void;
  };
  /** Opens every choice of the paste, or of the draft, in the side pane; none where there is no pane. */
  onAllChoices: (() => void) | undefined;
  /** A change made here is on its way to the core: the line is busy until it lands. */
  saving: boolean;
}) {
  const x = useText();
  const { quick, others } = useSettings(values, resolved, folders, varied);
  // The languages stay on the line while their list is open: a tick back to the profile's own
  // is often on the way to another language.
  const [ticking, setTicking] = useState(false);
  const changed = [
    ...quick.filter((r) => r.own || (ticking && r.key === "subtitles.languages")),
    ...others,
  ];
  const yours = useYours();
  const { line } = profile;
  const shown = line.kind === "one" ? (line.profile ?? yours) : undefined;
  const back = useBack(shown);
  const clear = () => onChange(withoutChanges(values));
  const chip = useChip();
  const scope = useScope();
  const changes = (
    <>
      {/* Each value after the first on a line has its dot in the gap before it; the one starting a line has it clipped off. */}
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-1 [clip-path:inset(-8px_-8px_-8px_0)] rtl:[clip-path:inset(-8px_0_-8px_-8px)]",
          card ? "px-2" : changed.length > 0 && "@max-md/paste:order-last @max-md/paste:basis-full",
        )}
      >
        {changed.map((r) => (
          <span
            key={r.key}
            className="relative max-w-full before:pointer-events-none before:absolute before:-start-[0.95rem] before:top-1/2 before:-translate-y-1/2 before:text-muted-foreground before:content-['·']"
          >
            <ValueLink
              setting={r}
              onChange={onChange}
              back={back}
              ticking={ticking}
              onTicking={(open) => {
                setTicking(open);
                onPicker(open);
              }}
            />
          </span>
        ))}
      </div>
      {changed.length ? (
        <span className="ms-auto inline-flex shrink-0 items-center">
          <SaveOffer menu="back" actions={saves} downloads={downloads} onBack={clear} />
        </span>
      ) : null}
    </>
  );
  return (
    <>
      <div
        role="group"
        aria-label={x.t("add.line.label")}
        aria-busy={saving}
        className={
          card
            ? "flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-md px-1.5 ring-1 ring-border ring-inset @sm/profile:flex-row @sm/profile:flex-wrap @sm/profile:items-center @sm/profile:justify-start @sm/profile:gap-x-3"
            : "flex flex-wrap items-center gap-x-4 gap-y-1 border-t py-1.5 ps-2 pe-2"
        }
      >
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1",
            card &&
              "flex-col items-start gap-y-0 @sm/profile:flex-row @sm/profile:items-center [&_button]:h-6 [&_button]:max-w-full [&>label]:min-h-6 [&>label]:max-w-full [&>label]:px-2 [&>label]:text-xs [&_[data-slot=checkbox]]:after:-inset-y-1",
          )}
        >
          {line.kind === "perSite" ? (
            <PerSitePicker
              line={line}
              downloads={downloads}
              onSite={profile.onSite}
              onPick={profile.onPick}
              onOpenChange={onPicker}
            />
          ) : (
            <ProfileSwitcher
              own={{
                value: shown ?? "",
                onPick: profile.onPick,
                ...(downloads === "list" ? {} : { downloads }),
                ...(line.sites.length === 0 && line.from === "yours"
                  ? {}
                  : { chip: { ...chip(line), ...(card ? { quiet: true } : {}) } }),
                ...scope(downloads),
              }}
              onOpenChange={onPicker}
              once={(close) => (
                <OneTimeChanges
                  values={values}
                  onChange={onChange}
                  resolved={resolved}
                  varied={varied}
                  folders={folders}
                  saves={saves}
                  downloads={downloads}
                  profile={shown}
                  onAllChoices={
                    onAllChoices &&
                    (() => {
                      close();
                      onAllChoices();
                    })
                  }
                />
              )}
            />
          )}
        </div>
        {card ? (
          changed.length ? (
            <div className="flex items-center gap-2 pb-1 @sm/profile:flex-1 @sm/profile:pb-0">
              {changes}
            </div>
          ) : null
        ) : (
          changes
        )}
      </div>
      {card ? null : (
        <div className="px-1 pb-1">
          <ProfileWhy
            line={line}
            onKeep={profile.onKeep}
            onBack={profile.onBack}
            embeddedFrom={profile.embeddedFrom}
          />
        </div>
      )}
    </>
  );
}

/**
 * "Back to ‹profile›", for the profile `key`, the one the paste's links
 * get, else this device's: every way back's words.
 */
function useBack(key?: string) {
  const x = useText();
  const s = useStore();
  const p = activeProfileOf(s.profiles, key ?? s.prefs.activeProfile);
  return x.t("save.back", { profile: p ? profileName(x.t, p) : "" });
}

/** `values` without its changes, keeping what is no change: a link's own answer, the list's own picks. */
const withoutChanges = (values: Draft): Draft =>
  Object.fromEntries(
    Object.entries(values).filter(([k]) => notChanges.has(k) || !sets(values, k)),
  ) as Draft;

/**
 * The one-time changes beside the profiles in a picker, the paste bar's or
 * Explore's: `values` over what `resolved` says the profile gives, Save
 * from `saves`, and All choices… where the picker has a pane to open.
 */
export function OneTimeChanges({
  values,
  onChange,
  resolved,
  varied,
  folders = 1,
  saves,
  downloads,
  onAllChoices,
  profile,
}: {
  /** The profile the changes are from, its Back to ‹profile›'s; else this device's. */
  profile?: string | undefined;
  values: Draft;
  onChange: (v: Draft) => void;
  resolved: Choices | undefined;
  /** Whether the profiles of the paste's links give a choice different values (`pasteVaried`). */
  varied?: ((key: string) => boolean) | undefined;
  /** How many folders the links save to, each once. */
  folders?: number;
  saves: ReadonlyArray<Action>;
  /** Which downloads Save's changes reach (`SaveOffer`). */
  downloads: number | "list";
  onAllChoices?: (() => void) | undefined;
}) {
  const { quick, others } = useSettings(values, resolved, folders, varied);
  const back = useBack(profile);
  return (
    <OnceChanges
      settings={quick}
      onChange={onChange}
      back={back}
      changed={quick.some((r) => r.own) || others.length > 0}
      save={<SaveOffer menu="offers" actions={saves} downloads={downloads} />}
      onReset={() => onChange(withoutChanges(values))}
      onAllChoices={onAllChoices}
    />
  );
}

/** A changed value on the line: a link opening its options, then the way back to the profile's. */
function ValueLink({
  setting: r,
  onChange,
  back,
  ticking,
  onTicking,
}: {
  setting: Setting;
  onChange: (v: Draft) => void;
  back: string;
  /** The subtitles' list of languages is open. */
  ticking: boolean;
  onTicking: (open: boolean) => void;
}) {
  const x = useText();
  const chooseFolder = useFolderChooser();
  const link = (
    <Button
      variant="link"
      className="h-auto min-h-0 max-w-full rounded-sm p-0 text-sm font-normal decoration-primary/50 decoration-dotted underline underline-offset-4 hover:bg-primary/10 hover:decoration-solid focus-visible:bg-primary/15 focus-visible:ring-0"
      aria-label={x.t("add.line.changed", { name: r.name, value: r.text })}
    />
  );
  // Many languages, or a long folder, end in an ellipsis at the line's width.
  const text = <span className="truncate">{r.text}</span>;
  if (r.key === "subtitles.languages")
    return (
      <Popover open={ticking} onOpenChange={onTicking}>
        <PopoverTrigger render={link}>{text}</PopoverTrigger>
        <PopoverContent
          align="start"
          capped
          className="w-[min(24rem,calc(100vw-2rem))] gap-3 overflow-y-auto p-3"
        >
          <PopoverTitle className="text-sm">{r.name}</PopoverTitle>
          <SubtitlesPicker setting={r} onChange={onChange} />
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => {
              onTicking(false);
              onChange(r.reset());
            }}
          >
            <RotateCcw aria-hidden />
            {back}
          </Button>
        </PopoverContent>
      </Popover>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={link}>{text}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-64">
        <DropdownMenuRadioGroup
          value={JSON.stringify(r.value)}
          onValueChange={(v) => onChange(r.pick(JSON.parse(v as string)))}
        >
          {r.options.map((o) => (
            <DropdownMenuRadioItem key={JSON.stringify(o)} value={JSON.stringify(o)}>
              {r.optionText(o)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {r.key === "folder" ? (
          <DropdownMenuItem
            onClick={() => chooseFolder(r.value as string | undefined, (f) => onChange(r.pick(f)))}
          >
            <FolderOpen aria-hidden />
            {x.t("add.line.chooseFolder")}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onChange(r.reset())}>
          <RotateCcw aria-hidden />
          {back}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A quick setting's values, one of them picked. */
function Pills({ setting: r, onChange }: { setting: Setting; onChange: (v: Draft) => void }) {
  return r.options.map((o) => {
    const picked = same(o, r.value);
    return (
      <Button
        key={JSON.stringify(o)}
        role="radio"
        aria-checked={picked}
        size="sm"
        variant="outline"
        className={cn(
          "rounded-full font-normal",
          picked && "border-primary/70 bg-primary/10 text-primary",
        )}
        onClick={() => onChange(r.pick(o))}
      >
        {picked ? <Check aria-hidden /> : null}
        {r.optionText(o)}
      </Button>
    );
  });
}

/** The subtitles' values that name no language, over every language to tick, as the editor has them. */
function SubtitlesPicker({
  setting: r,
  onChange,
}: {
  setting: Setting;
  onChange: (v: Draft) => void;
}) {
  const x = useText();
  const none = r.options.find((o) => Array.isArray(o) && o.length === 0);
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label={r.name} className="flex flex-wrap gap-1.5">
        <Pills
          setting={{ ...r, options: r.options.filter((o) => !Array.isArray(o) || !o.length) }}
          onChange={onChange}
        />
      </div>
      <p className="text-xs font-medium">{x.t("choices.pickLanguages")}</p>
      <LanguageField
        label={r.name}
        picked={Array.isArray(r.value) ? r.value : []}
        // The last one unticked is no subtitles, or the profile's where there must be some.
        set={(v) =>
          onChange(v !== undefined ? r.pick(v) : none === undefined ? r.reset() : r.pick(none))
        }
      />
    </div>
  );
}

/**
 * The one-time changes beside the profiles in the picker: each quick setting
 * as a row that opens its values (`SubtitlesPicker`, else pills), one at a time, a changed one with
 * its own way back; once anything changed, Reset all and Save; then All
 * choices….
 */
function OnceChanges({
  settings,
  onChange,
  back,
  save,
  changed,
  onReset,
  onAllChoices,
}: {
  settings: ReadonlyArray<Setting>;
  onChange: (v: Draft) => void;
  /** The way back's words: Back to ‹profile›. */
  back: string;
  /** Save ▾, its offers alone: Reset all beside it is the way back. */
  save: ReactNode;
  /** The paste changes something from the profile, here or elsewhere. */
  changed: boolean;
  onReset: () => void;
  onAllChoices: (() => void) | undefined;
}) {
  const x = useText();
  const chooseFolder = useFolderChooser();
  const [opened, setOpened] = useState<Key>();
  return (
    <div className="flex flex-col gap-1">
      <p className="px-2 text-sm">
        <span className="font-medium">{x.t("add.once.title")}</span>{" "}
        <span className="text-muted-foreground">{x.t("add.once.scope")}</span>
      </p>
      <ul className="flex flex-col">
        {settings.map((r) => {
          const Icon = icons[r.key] ?? SlidersHorizontal;
          const on = opened === r.key;
          return (
            <li key={r.key} className="flex flex-col">
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  aria-expanded={on}
                  onClick={() => setOpened(on ? undefined : r.key)}
                  className={cn(
                    "h-auto min-w-0 flex-1 justify-start gap-2.5 px-2 py-2 text-start font-normal hover:bg-muted/60",
                    on && "bg-muted/60",
                  )}
                >
                  <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="shrink-0 font-medium">{r.name}</span>
                  <span
                    className={cn(
                      "ms-auto truncate",
                      r.own ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    {r.text}
                  </span>
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 text-muted-foreground transition-transform",
                      on && "rotate-180",
                    )}
                  />
                </Button>
                {r.own ? (
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    className="rounded-full text-muted-foreground"
                    aria-label={x.t("add.once.back", { name: r.name, back })}
                    title={back}
                    onClick={() => onChange(r.reset())}
                  >
                    <RotateCcw aria-hidden />
                  </Button>
                ) : null}
              </div>
              {on && r.key === "subtitles.languages" ? (
                <div className="ps-8 pe-2 pt-1 pb-2.5">
                  <SubtitlesPicker setting={r} onChange={onChange} />
                </div>
              ) : on ? (
                <div
                  role="radiogroup"
                  aria-label={r.name}
                  className="flex flex-wrap gap-1.5 ps-8 pe-2 pt-1 pb-2.5"
                >
                  <Pills setting={r} onChange={onChange} />
                  {r.key === "folder" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-full font-normal"
                      onClick={() =>
                        chooseFolder(r.value as string | undefined, (f) => onChange(r.pick(f)))
                      }
                    >
                      <FolderOpen aria-hidden />
                      {x.t("add.line.chooseFolder")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-1 px-1 pt-1">
        {changed ? (
          <>
            <Button size="sm" variant="outline" onClick={onReset}>
              {x.t("add.once.reset")}
            </Button>
            {save}
          </>
        ) : null}
        {onAllChoices ? (
          <Button size="sm" variant="outline" className="ms-auto" onClick={onAllChoices}>
            {x.t("add.once.all")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

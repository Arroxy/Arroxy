// The profile and what a paste changes from it: Watch's settings line
// (`QuickSettings`), with a line under it saying why the profile applies
// (`SiteProfile.tsx`), and on the add bar the profile's row (`ProfilePicker`,
// with the quick profiles of `QuickProfiles.tsx`) and Just this once. The line holds the profile's
// picker and, beside it, Just this once; then only what the paste changes from
// the profile, each value a link that opens its options and the way back, then
// Save ▾. On the add bar Just this once itself shows the values, so the bar is
// as tall with changes as without.
// Just this once (`JustThisOnce`) offers the choices the person pinned, the
// rows the choices editor leads with, whichever profile the links get, and any
// other the paste changes: each a row of pills or its own field, then Reset all, Save and All choices…, which
// opens every choice in the side pane. A change is the paste's own (its adds'
// layer, or the draft the next look-up takes), so it goes once the paste is
// downloaded; picking the profile's own value is no change at all. What the
// profile gives each choice is the core's, from the plan of the paste, or of
// the draft alone before any link.
import { type ReactElement, useId, useRef, useState } from "react";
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
  SlidersVertical,
} from "lucide-react";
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
import { OneLine } from "@/components/coded";
import { Fitting } from "@/components/fitting";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useValueText } from "@/screens/choices/words";
import { folderPlaces, placeValue, useFolderChooser } from "@/screens/choices/FolderField";
import { ChoicePanel, TextControl } from "@/screens/choices/ChoiceControl";
import { LanguageField } from "@/screens/choices/LanguageField";
import { isSection, SectionIcon } from "@/screens/choices/SectionIcon";
import { SaveOffer } from "@/screens/choices/SaveOffer";
import { useHeld, usePressing } from "@/components/pressing";
import { ProfileSwitcher } from "@/screens/profiles/ProfileSwitcher";
import { type Action, type Plan, useOffParts, useStore } from "@/store";
import { pinnedRows } from "@/view/choiceEditor";
import {
  type Below,
  beneathOf,
  type ChoiceRow,
  type Draft,
  givenOf,
  isAccepted,
  type Key,
  subtitleModes,
  withSubtitles,
} from "@/view/choices";
import { profileGives } from "@/view/paste";
import { usePins } from "@/view/pins";
import { useQuickProfiles } from "@/view/quickProfiles";
import { activeProfileOf, profileName } from "@/view/profile";
import { useLineText } from "@/view/refused";
import type { LineId, PasteSite, ProfileLine } from "@/view/siteProfile";
import {
  asOneRow,
  insideSwitch,
  subtitlesUnder,
  textSwitch,
  type SwitchesRead,
  whereIn,
  whereRow,
  wheresOf,
  whereSwitches,
  withWhere,
} from "@/view/subtitlesWhere";
import { choiceNames } from "@/view/value";
import { rowTile } from "./AddTiles";
import { QuickProfiles } from "./QuickProfiles";
import { PerSitePicker, ProfileWhy, useChip, useScope, useYours } from "./SiteProfile";

type Choices = Plan["planned"][number]["choices"];
type Resolved = {
  readonly value?: unknown;
  readonly layer?: string;
  readonly source?: string;
  readonly inactive?: unknown;
  readonly beneath?: { readonly value?: unknown };
  readonly subtitles?: Got & { readonly beneath?: Got };
  readonly read?: SwitchesRead;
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
const editorOrder: ReadonlyArray<Key> = choiceGroups
  .flatMap((g) => g.keys)
  .filter((k) => k !== insideSwitch && k !== textSwitch);
// A link's item or list is that link's own answer, a list's entries, how many and their order
// are the list's own, picked in its pane, and `*` makes the paste ask: none is a change from
// the profile.
const notChanges = new Set<string>(["*", "itemOrList", "profile", "entries", "howMany", "order"]);

// Of them, those with a row in the editor, which the list's own pane sets.
const listsOwn = new Set<Key>(["entries", "howMany", "order"]);
// The choices whose value takes more than pills.
const inPanel = new Set<ChoiceRow["control"]>(["name", "range", "several", "languages"]);
// Those typed, whose text passes through values the core refuses and the profile's own on its way.
const typedIn = new Set<ChoiceRow["control"]>(["text", "name", "range"]);
const sectionOf = (key: Key) => choiceGroups.find((g) => g.keys.includes(key))?.id;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether the paste sets `key` itself: a question it answered as asked
 * (`accepted`) gives way to the layers below, so it changes nothing.
 */
const sets = (values: Draft, key: string) =>
  (key === whereRow ? whereSwitches : [key]).some(
    (k) =>
      Object.hasOwn(values, k) && !isAccepted((values as { readonly [k: string]: unknown })[k]),
  );

/** One choice as the line and Just this once show it. */
type Setting = {
  readonly key: Key;
  readonly name: string;
  /** The paste sets it. */
  readonly own: boolean;
  /** Its value now: the paste's, else the profile's; undefined while the core hasn't said, or where the links' differ. */
  readonly value: unknown;
  /** Its value in words, standing alone. */
  readonly text: string;
  /** Its value in words, beside its name. */
  readonly beside: string;
  /** What the profile gives it; undefined where nothing does, or where the links' give different values. */
  readonly inherited: unknown;
  /** The links' profiles give it different values, and the paste sets none. */
  readonly differs: boolean;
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
  for (const k of key === whereRow ? whereSwitches : [key]) delete next[k];
  return next as Draft;
};

/**
 * One choice as the line and Just this once show it, with what the profile
 * gives it beneath the paste (`resolved`, `varied`).
 */
function useSetting(
  values: Draft,
  resolved: Choices | undefined,
  folders: number,
  varied: ((key: string) => boolean) | undefined,
) {
  const x = useText();
  const off = useOffParts();
  const valueText = useValueText();
  const places = folderPlaces(x.name.places).map(placeValue);
  const choices = asOneRow(resolved ?? {}) as { readonly [k: string]: Resolved | undefined };
  const variesIn = (key: Key) =>
    (key === whereRow ? whereSwitches : [key]).some((k) => varied?.(k) === true);
  const kind =
    (values as Draft & { readonly kind?: unknown }).kind ?? givenOf(choices["kind"])?.value;
  // The words of a value that say by themselves which choice it is; any other's name it.
  const alone = (key: Key, v: unknown, text: string) => {
    if (key === "quality.height" && typeof v === "number") return x.t("add.line.height", { n: v });
    if (key === "subtitles.languages" && same(v, [])) return x.t("add.line.noSubtitles");
    return (key === "kind" || key === "folder") && v !== "ask" ? text : undefined;
  };
  return (key: Key): Setting => {
    const r = givenOf(choices[key]);
    // The subtitles read what the core says comes of every choice about them,
    // none as the empty list that turns them off.
    const got = key === "subtitles.languages" ? choices[key]?.subtitles : undefined;
    const read = (v: unknown) => (v === "off" ? [] : v);
    // What the profile gives it: beneath the paste's own value, where the plan has it.
    const given = got ?? r;
    const profiles = profileGives(key, choices);
    const placed = key === whereRow ? choices[key] : undefined;
    const mine =
      key === whereRow
        ? whereIn(values, placed?.read && { value: placed.value, read: placed.read })
        : (values as { readonly [k: string]: unknown })[key];
    // The profile's own value is no change, as after an Update made it the profile's,
    // unless another link's profile gives another.
    const unchanged = (v: unknown) => same(v, profiles) && !variesIn(key);
    const own = sets(values, key) && !(given !== undefined && unchanged(mine));
    // Languages picked where a switch leaves subtitles off read as the core says, once it has read them.
    const seen = got !== undefined && same(mine, choices[key]?.value) ? read(got.value) : mine;
    // A value just taken back reads as the profile's at once: the core's last answer still has it.
    // Where the links' profiles give different ones, none of them is what applies.
    const differs = !own && variesIn(key);
    const value = own ? seen : differs ? undefined : (profiles ?? read(given?.value));
    const offered =
      key === "folder"
        ? places
        : key === "subtitles.languages"
          ? subtitleModes(kind)
          : key === whereRow
            ? wheresOf(off)
            : offeredValues(key).filter((v) => !offChoice(off, key, v));
    const all = [...offered, "ask"];
    const options = value === undefined || all.some((o) => same(o, value)) ? all : [value, ...all];
    const name = choiceNames(x, [key])[0]!;
    const place = choices[whereRow];
    const subtitles = {
      where: whereIn(values, place?.read && { value: place.value, read: place.read }),
      under: got?.layer === "add" ? subtitlesUnder(choices) : undefined,
    };
    const bare = (v: unknown) => valueText.bare(key, v as never);
    // Links that save to different folders: how many, rather than the first one's.
    const several = key === "folder" && !own && folders > 1;
    const words = value === undefined ? undefined : alone(key, value, bare(value));
    const text = several
      ? x.t("switcher.savesMany", { count: folders })
      : value === undefined
        ? resolved === undefined
          ? "…"
          : differs
            ? x.t("choices.mixed")
            : // Nothing gives it a value: a filter keeps everything, any other is Arroxy's to pick.
              x.t(key.startsWith("filter.") ? "choices.any" : "choices.automatic")
        : (words ?? x.t("add.line.other", { name, value: bare(value) }));
    return {
      key,
      name,
      own,
      value,
      text,
      beside: value === undefined || several ? text : (words ?? bare(value)),
      inherited: variesIn(key) ? undefined : profiles,
      differs,
      options,
      optionText: bare,
      pick: (v) => {
        const next =
          key === "subtitles.languages"
            ? withSubtitles(values, v, { ...subtitles, inherits: unchanged(v) })
            : key === whereRow
              ? withWhere(values, v)
              : ({ ...values, [key]: v } as Draft);
        return unchanged(v) && key !== "subtitles.languages" ? without(next, key) : next;
      },
      reset: () =>
        key === "subtitles.languages"
          ? withSubtitles(values, undefined, subtitles)
          : without(values, key),
    };
  };
}

/**
 * The paste's profile as the core planned its links (`line`), and what the
 * picker and the line under it write: a profile for this paste's downloads
 * (`onPick`), the way back to what its links get (`onBack`), the picked one
 * for a line of the list (`onKeep`), a site's own (`onSite`).
 */
type PasteProfile = {
  readonly line: ProfileLine;
  /** The one picked, from the press on, while `line` is still the last plan's. */
  readonly named?: string | undefined;
  /** The pick was just taken back, while `line` still names it. */
  readonly wentBack?: boolean | undefined;
  /** Where the one pasted page's media is embedded from, when it is. */
  readonly embeddedFrom?:
    | { readonly host: string; readonly entryWord: string; readonly page: string }
    | undefined;
  readonly onPick: (profile: string) => void;
  readonly onBack: () => void;
  readonly onKeep: (id: LineId) => void;
  readonly onSite: (site: PasteSite, profile: string | null) => void;
};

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
  planned,
  varied,
  folders,
  saves,
  downloads,
  oneItem,
  profile,
  onAllChoices,
  onPicker,
  saving,
  pressing = false,
}: {
  /** Hears the picker, Just this once and the line's list of languages open and close: each shows what the profile gives. */
  onPicker: (open: boolean) => void;
  values: Draft;
  onChange: (v: Draft) => void;
  resolved: Choices | undefined;
  /** The core's plan of `values`, which says why it refuses one, where `resolved` is a task's own. */
  planned?: Choices | undefined;
  /** Whether the profiles of the paste's links give a choice different values (`pasteVaried`). */
  varied?: ((key: string) => boolean) | undefined;
  /** How many folders the paste's links save to, each once. */
  folders: number;
  saves: ReadonlyArray<Action>;
  /** Which downloads Save's changes reach (`SaveOffer`). */
  downloads: number | "list";
  /** The paste is one item, not a list (`EditorInput`). */
  oneItem?: boolean | undefined;
  profile: PasteProfile;
  /** Opens every choice of the paste, or of the draft, in the side pane; none where there is no pane. */
  onAllChoices: (() => void) | undefined;
  /** A change made here is on its way to the core: the line is busy until it lands. */
  saving: boolean;
  /** A press that what the line says could move from under (`usePressing`): it stays as it was. */
  pressing?: boolean | undefined;
}) {
  const x = useText();
  const setting = useSetting(values, resolved, folders, varied);
  // The languages stay on the line while their list is open: a tick back to the profile's own
  // is often on the way to another language.
  const [ticking, setTicking] = useState(false);
  // A field left by a press writes what was typed in it, which adds to the line.
  const changed = useHeld(
    changedIn(values, setting, ticking ? "subtitles.languages" : undefined),
    pressing,
  );
  const { line } = profile;
  const shown = useShownProfile(line);
  const back = useBack(shown, line.kind === "perSite");
  const clear = () => onChange(withoutChanges(values));
  return (
    <>
      <div
        role="group"
        aria-label={x.t("add.line.label")}
        aria-busy={saving}
        className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t py-1.5 ps-2 pe-2"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <ProfilePicker profile={profile} downloads={downloads} onOpenChange={onPicker} />
          <JustThisOnce
            values={values}
            onChange={onChange}
            resolved={resolved}
            planned={planned}
            varied={varied}
            folders={folders}
            saves={saves}
            downloads={downloads}
            oneItem={oneItem}
            each={line.kind === "perSite"}
            profile={shown}
            onAllChoices={onAllChoices}
            onOpenChange={onPicker}
          />
        </div>
        {/* Each value after the first on a line has its dot in the gap before it; the one starting a line has it clipped off. */}
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-1 [clip-path:inset(-8px_-8px_-8px_0)] rtl:[clip-path:inset(-8px_0_-8px_-8px)]",
            changed.length > 0 && "@max-md/paste:order-last @max-md/paste:basis-full",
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
      </div>
      <div className="px-1 pb-1">
        <ProfileWhy
          line={line}
          onKeep={profile.onKeep}
          onBack={profile.onBack}
          embeddedFrom={profile.embeddedFrom}
        />
      </div>
    </>
  );
}

/** The profile a paste's links get, where they get one: the paste's, else this device's. */
export function useShownProfile(line: ProfileLine) {
  const yours = useYours();
  return line.kind === "one" ? (line.profile ?? yours) : undefined;
}

/**
 * The picker of a paste's profile, or of each site's where its links get
 * different ones.  `tile`: the add bar's row, the device's own profile and the
 * quick ones, each picked with one press, before the arrow that opens it; with
 * no quick one, a tile of the profile alone that does.
 */
export function ProfilePicker({
  profile,
  downloads,
  tile,
  onOpenChange,
}: {
  profile: Pick<PasteProfile, "line" | "named" | "wentBack" | "onPick" | "onBack" | "onSite">;
  /** Which downloads a pick reaches. */
  downloads: number | "list";
  tile?: boolean | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const { line } = profile;
  const shown = useShownProfile(line);
  const chip = useChip();
  const scope = useScope();
  const usual = useStore().prefs.activeProfile;
  const pinned = useQuickProfiles()?.keys ?? [];
  // As it was while the menu is open, whose pins change it: the menu hangs from it.
  const [open, setOpen] = useState(false);
  const quick = useHeld(
    pinned.some((key) => key !== usual),
    open,
  );
  const heard = (now: boolean) => {
    setOpen(now);
    onOpenChange(now);
  };
  const button = tile !== true ? undefined : quick && usual !== undefined ? "arrow" : "whole";
  const picker =
    line.kind === "perSite" ? (
      <PerSitePicker
        tile={button}
        line={line}
        downloads={downloads}
        onSite={profile.onSite}
        onPick={profile.onPick}
        onOpenChange={heard}
      />
    ) : (
      <ProfileSwitcher
        grouped
        tile={button}
        own={{
          value: shown ?? "",
          onPick: profile.onPick,
          ...(downloads === "list" ? {} : { downloads }),
          ...(line.sites.length === 0 && line.from === "yours" ? {} : { chip: chip(line) }),
          ...scope(downloads),
        }}
        onOpenChange={heard}
      />
    );
  if (tile !== true) return picker;
  const named = line.kind === "one" ? profile.named : undefined;
  const picked = named !== undefined || (line.kind === "one" && line.from === "download");
  // What they get with no pick: before any link, which has no line yet, the device's own.
  const gets =
    line.kind !== "one"
      ? undefined
      : line.from !== "download"
        ? shown
        : (line.gets ?? (line.sites.length === 0 ? usual : undefined));
  // Lit from the press on, either way.
  const now = named ?? (profile.wentBack === true ? gets : undefined) ?? shown;
  return (
    <QuickProfiles
      usual={quick ? usual : undefined}
      pinned={pinned}
      now={now}
      site={line.kind === "perSite" || (line.from === "site" && now === shown)}
      onPick={(key) => {
        // The lit one pressed again, or the one they get anyway, is the way back from a pick.
        if (key !== undefined && key !== gets) profile.onPick(key);
        else if (picked) profile.onBack();
      }}
      menu={picker}
    />
  );
}

/**
 * "Back to ‹profile›", for the profile `key`, the one the paste's links
 * get, else this device's; to each link's own, where they get different ones
 * (`each`): every way back's words.
 */
function useBack(key: string | undefined, each: boolean) {
  const x = useText();
  const s = useStore();
  const p = activeProfileOf(s.profiles, key ?? s.prefs.activeProfile);
  return each
    ? x.t("links.backToEach")
    : x.t("save.back", { profile: p ? profileName(x.t, p) : "" });
}

/** `values` without its changes, keeping what is no change: a link's own answer, the list's own picks. */
export const withoutChanges = (values: Draft): Draft =>
  Object.fromEntries(
    Object.entries(values).filter(([k]) => notChanges.has(k) || !sets(values, k)),
  ) as Draft;

/**
 * What `values` changes from the profile, each choice as `setting` reads it:
 * the quick settings first, then the rest in the editor's order; and `also`,
 * whether it is changed or not.
 */
const changedIn = (values: Draft, setting: (key: Key) => Setting, also?: Key) =>
  [...quickSettings, ...editorOrder.filter((k) => !quickSettings.includes(k))]
    .filter((k) => k === also || (!notChanges.has(k) && sets(values, k)))
    .map(setting)
    .filter((r) => r.own || r.key === also);

/**
 * Just this once: a button beside the profile's picker on Watch and in
 * Explore, and a row tile under it on the add bar (`look`), whose popover
 * changes the pinned choices for these downloads alone: `values` over what
 * `resolved` says the profile gives, Save from `saves`, and All choices…
 * where there is a pane to open.
 */
export function JustThisOnce({
  onOpenChange,
  look = "words",
  saving,
  ...changes
}: Parameters<typeof OnceChanges>[0] & {
  /** Hears the popover open and close. */
  onOpenChange?: ((open: boolean) => void) | undefined;
  /**
   * `icon`: its icon alone, on a toolbar with no room for its words, which its
   * hint and its name then say. `tile`: the add bar's, whose words give way to
   * the values changed, those that fit, with every one in its hint and name.
   */
  look?: "words" | "icon" | "tile";
  /** A change made here is on its way to the core. */
  saving?: boolean | undefined;
}) {
  const x = useText();
  const [open, setOpenState] = useState(false);
  const setOpen = (o: boolean) => {
    setOpenState(o);
    onOpenChange?.(o);
  };
  const popup = useRef<HTMLDivElement>(null);
  const [pressing, press] = usePressing();
  const { values, resolved, varied, folders = 1, each = false, onAllChoices } = changes;
  const setting = useSetting(values, resolved, folders, varied);
  const changed = changedIn(values, setting);
  const any = changed.length > 0;
  const name = x.t("add.once.title");
  // Its colour says a change by eye alone: its name and its hint count them.
  const said = any
    ? x.lists({ type: "unit" }).format([name, x.t("question.changed", { count: changed.length })])
    : name;
  const button: ReactElement =
    look === "tile" ? (
      <Button
        variant="outline"
        aria-busy={saving}
        title={
          any
            ? changed
                .map((r) => x.t("add.line.other", { name: r.name, value: r.beside }))
                .join("\n")
            : undefined
        }
        className={cn(
          rowTile.button,
          "pointer-coarse:h-9",
          any &&
            "border-primary/70 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary aria-expanded:bg-primary/15 aria-expanded:text-primary",
        )}
      />
    ) : look === "icon" ? (
      <Button
        size="icon-sm"
        variant="outline"
        className={cn(
          "shrink-0 rounded-full",
          any && "border-primary/70 bg-primary/10 text-primary",
        )}
        aria-label={said}
        title={said}
      />
    ) : (
      <Button
        variant="ghost"
        aria-label={any ? said : undefined}
        title={any ? said : undefined}
        className={cn(
          "h-8 min-w-0 shrink justify-start gap-2 px-2 text-start aria-expanded:bg-muted",
          any && "text-primary hover:text-primary aria-expanded:text-primary",
        )}
      />
    );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={button}>
        <SlidersVertical
          aria-hidden
          className={cn("size-4 shrink-0", look === "tile" && rowTile.icon)}
        />
        {look === "tile" ? (
          <>
            {any ? (
              <>
                {/* The button's name; the values that fit are its picture. */}
                <span className="sr-only">
                  {x.t("add.line.other", {
                    name,
                    value: x.lists().format(changed.map((r) => r.text)),
                  })}
                </span>
                <Fitting values={changed.map((r) => r.text)} />
              </>
            ) : (
              // Takes no press of its own, as `Fitting`, which may take its place mid-press.
              <span className="pointer-events-none min-w-0 flex-1 truncate">{name}</span>
            )}
            <ChevronDown aria-hidden className={rowTile.arrow} />
          </>
        ) : look === "icon" ? null : (
          <>
            <OneLine className="min-w-0 font-normal">{name}</OneLine>
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </PopoverTrigger>
      {/* Focus starts on the popover itself, as the profiles' does. */}
      <PopoverContent
        {...press}
        ref={popup}
        initialFocus={popup}
        align="end"
        capped
        className="w-[min(25rem,calc(100vw-2rem))] gap-0 overflow-hidden p-0"
      >
        <PopoverHeader className="shrink-0 gap-0 px-5 pt-3">
          <PopoverTitle>{name}</PopoverTitle>
          <PopoverDescription>
            {x.t("add.once.scope", { of: each ? "each" : "one" })}
          </PopoverDescription>
        </PopoverHeader>
        <OnceChanges
          {...changes}
          pressing={pressing}
          onAllChoices={
            onAllChoices &&
            (() => {
              setOpen(false);
              onAllChoices();
            })
          }
        />
      </PopoverContent>
    </Popover>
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
 * Just this once's rows: each pinned choice and each other one these links
 * change (`pinnedRows`), opening its values or its field, one at a time, a
 * changed one with its own way back; under them, always in sight, Reset all
 * and Save once anything changed, and All choices….
 */
function OnceChanges({
  values,
  onChange,
  resolved,
  planned = resolved,
  varied,
  folders = 1,
  saves,
  downloads,
  oneItem,
  each = false,
  profile,
  onAllChoices,
  pressing = false,
}: {
  values: Draft;
  onChange: (v: Draft) => void;
  resolved: Choices | undefined;
  /** The core's plan of `values`, which says why it refuses one, where `resolved` is a task's own. */
  planned?: Choices | undefined;
  /** Whether the profiles of the paste's links give a choice different values (`pasteVaried`). */
  varied?: ((key: string) => boolean) | undefined;
  /** How many folders the links save to, each once. */
  folders?: number | undefined;
  saves: ReadonlyArray<Action>;
  /** Which downloads Save's changes reach (`SaveOffer`). */
  downloads: number | "list";
  /** The links are one item, not a list (`EditorInput`). */
  oneItem?: boolean | undefined;
  /** The links have different profiles. */
  each?: boolean | undefined;
  /** The profile the changes are from, its Back to ‹profile›'s; else this device's. */
  profile?: string | undefined;
  onAllChoices?: (() => void) | undefined;
  /** Something in the popover is pressed: its rows stay where they are. */
  pressing?: boolean | undefined;
}) {
  const x = useText();
  const off = useOffParts();
  const pins = usePins();
  const back = useBack(profile, each);
  // What the open row's field holds, once typed in.
  const [typing, setTyping] = useState<Typing>();
  const setting = useSetting(values, resolved, folders, varied);
  const below = belowOf(resolved, varied);
  const judged = planned === resolved ? below : belowOf(planned, varied);
  const changes = changedIn(values, setting).map((c) => c.key);
  const changed = changes.length > 0;
  // One change alone opens on its values, since changing it again is what brings a person back.
  const [opened, setOpened] = useState(changes.length === 1 ? changes[0] : undefined);
  // A choice once changed keeps its row until the popover closes, so taking the change back,
  // or picking a kind whose pins lack it, takes no row from under the pointer.
  const [kept, setKept] = useState<ReadonlyArray<Key>>(changes);
  const more = changes.filter((k) => !kept.includes(k));
  if (more.length > 0) setKept([...kept, ...more]);
  const rows = pinnedRows(x, { values, off, below, pins, oneItem, skip: listsOwn }, kept);
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3 pt-2">
        <ul className="flex flex-col">
          {rows.map(({ def, inactiveText }) => (
            <OnceRow
              key={def.key}
              def={def}
              setting={setting(def.key)}
              inactive={inactiveText}
              invalid={judged[def.key]?.invalid}
              back={back}
              open={opened === def.key}
              onOpen={(open) => {
                setOpened(open ? def.key : undefined);
                setTyping(undefined);
              }}
              typing={opened === def.key ? typing : undefined}
              onTyping={setTyping}
              pressing={pressing}
              onChange={onChange}
            />
          ))}
        </ul>
        {/* How a choice comes to be here, until the person has changed a pin. */}
        {onAllChoices && pins !== undefined && pins.pins === undefined ? (
          <p className="px-2 text-xs text-muted-foreground">{x.t("add.once.pin")}</p>
        ) : null}
      </div>
      {changed || onAllChoices ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-t px-4 py-3">
          {changed ? (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setTyping(undefined);
                  onChange(withoutChanges(values));
                }}
              >
                {x.t("add.once.reset")}
              </Button>
              <SaveOffer menu="offers" actions={saves} downloads={downloads} />
            </>
          ) : null}
          {onAllChoices ? (
            <Button size="sm" variant="outline" className="ms-auto" onClick={onAllChoices}>
              {x.t("add.once.all")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

// What lies beneath the paste, as the editor's rules read it (`beneathOf`). Where the links
// make different kinds, none of them speaks for the kind, nor says what has no use.
const belowOf = (
  resolved: Choices | undefined,
  varied: ((key: string) => boolean) | undefined,
): Readonly<Record<string, Below>> => {
  const below = beneathOf((resolved ?? {}) as never, "add", (layer) => layer);
  if (varied?.("kind") !== true) return below;
  return Object.fromEntries(
    Object.entries(below).map(([k, b]) => [
      k,
      k === "kind"
        ? { ...b, mixed: true as const }
        : b.inactive?.code === "not_for_kind"
          ? { ...b, inactive: undefined }
          : b,
    ]),
  );
};

/** What a field holds: a value, or undefined for none. */
type Typing = { readonly value: unknown };

/**
 * A choice's row: its value beside its name, and under them what sets it, while `open`. A
 * typed value is written as its field is left, whole: half typed, a name pattern is one the
 * core refuses, and each letter would have the whole paste planned again.
 */
function OnceRow({
  def,
  setting: r,
  inactive,
  invalid,
  back,
  open,
  onOpen,
  typing,
  onTyping,
  pressing,
  onChange,
}: {
  def: ChoiceRow;
  setting: Setting;
  /** Why it does nothing now, if it does. */
  inactive: string | undefined;
  /** Why the core refuses its value, if it does. */
  invalid: Below["invalid"];
  /** The way back's words: Back to ‹profile›. */
  back: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** What its field holds while it is typed in, a choice whose value is typed. */
  typing: Typing | undefined;
  onTyping: (t: Typing | undefined) => void;
  pressing: boolean;
  onChange: (v: Draft) => void;
}) {
  const x = useText();
  const chooseFolder = useFolderChooser();
  const lineText = useLineText();
  const why = useId();
  const wrong = useId();
  // Of the value the paste has, not of one being typed over it.
  const now = typing && !same(typing.value, r.value) ? undefined : invalid;
  // What comes as a press leaves its field shows once the press is over.
  const { problem, own } = useHeld({ problem: now, own: r.own }, pressing);
  // The pattern's own field says what is wrong with it.
  const refused =
    problem === undefined || (open && def.control === "name") ? undefined : lineText(problem);
  const said =
    [inactive !== undefined && why, refused !== undefined && wrong].filter(Boolean).join(" ") ||
    undefined;
  const typed = typedIn.has(def.control);
  const section = sectionOf(def.key);
  const Icon = icons[def.key];
  const write = (v: unknown) => onChange(v === undefined ? r.reset() : r.pick(v));
  const line = {
    key: def.key,
    def,
    label: r.name,
    text: typing?.value === undefined ? r.beside : r.optionText(typing.value),
    value: r.value,
    picked: typing ? typing.value : r.own ? r.value : undefined,
    inherited: r.inherited,
    open: r.differs || r.value === "ask",
    invalid: problem,
    options: r.options.map((value) => ({ value, text: r.optionText(value) })),
    set: (v: unknown) => (typed ? onTyping({ value: v }) : write(v)),
  };
  // Leaves a typed value with the paste; the field goes on showing it, the profile's own too.
  const leave = () => {
    if (typing && !same(typing.value, r.own ? r.value : undefined)) write(typing.value);
  };
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          aria-expanded={open}
          aria-describedby={said}
          onClick={() => onOpen(!open)}
          className={cn(
            "h-auto min-w-0 flex-1 justify-start gap-2.5 px-2 py-2 text-start font-normal hover:bg-muted/60",
            open && "bg-muted/60",
          )}
        >
          {Icon ? (
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : section !== undefined && isSection(section) ? (
            <SectionIcon id={section} className="size-4 shrink-0 text-muted-foreground" />
          ) : null}
          {/* The name wraps before its value loses its room. */}
          <span
            className={cn(
              "min-w-0 font-medium whitespace-normal",
              inactive !== undefined && "text-muted-foreground",
            )}
          >
            {r.name}
          </span>
          <OneLine
            className={cn(
              "ms-auto min-w-[min(6rem,40%)] text-end",
              r.own ? "text-primary" : "text-muted-foreground",
            )}
          >
            {r.beside}
          </OneLine>
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        </Button>
        {own ? (
          <Button
            size="icon-xs"
            variant="ghost"
            className="rounded-full text-muted-foreground"
            aria-label={x.t("add.once.back", { name: r.name, back })}
            title={back}
            onClick={() => {
              onTyping(undefined);
              onChange(r.reset());
            }}
          >
            <RotateCcw aria-hidden />
          </Button>
        ) : null}
      </div>
      {inactive === undefined ? null : (
        <p id={why} className="ps-8.5 pe-2 pb-1 text-xs text-muted-foreground">
          {inactive}
        </p>
      )}
      {refused === undefined ? null : (
        <p id={wrong} className="ps-8.5 pe-2 pb-1 text-xs text-destructive">
          {refused}
        </p>
      )}
      {!open ? null : (
        <div
          className="ps-8 pe-2 pt-1 pb-2.5"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) leave();
          }}
          // Escape closes the popover with the field still in it; Enter on a button is its press.
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && e.target instanceof HTMLInputElement))
              leave();
          }}
        >
          {def.key === "subtitles.languages" ? (
            <SubtitlesPicker setting={r} onChange={onChange} />
          ) : def.key !== "folder" && def.control === "text" ? (
            <TextControl line={line} describedBy={said} />
          ) : inPanel.has(def.control) ? (
            <div className="flex flex-col gap-3">
              <ChoicePanel line={line} describedBy={said} />
            </div>
          ) : (
            <div role="radiogroup" aria-label={r.name} className="flex flex-wrap gap-1.5">
              <Pills setting={r} onChange={onChange} />
              {def.key === "folder" ? (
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
          )}
        </div>
      )}
    </li>
  );
}

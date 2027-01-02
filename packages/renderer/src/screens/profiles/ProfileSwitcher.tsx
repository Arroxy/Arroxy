// The profile of what is being added, as the paste bar, Explore and the
// playlist chooser show it: its name and a grid to pick another, for these
// downloads alone; Settings' Profiles for links says what the rest get. Your
// defaults are reached from the intro line, not offered as a card. A card is
// its icon and name; hovering it says what picking it changes. The grid's
// footer edits the one in use. The bar's button also says where the profile
// came from (`own.chip`), wearing the site's mark when it is the site's.
// Where Just this once (`JustThisOnce`) stands too, on the add bar, on Watch
// and in Explore, the profiles are listed by group (`grouped`), each with the
// pin that keeps it on the download bar; on the add bar its button is a tile
// under the download tiles, or the arrow that ends the row of quick profiles (`tile`).
import { Check, ChevronDown, Pencil, Plus, Settings2 } from "lucide-react";
import {
  Archive,
  AudioLines,
  BookOpen,
  Captions,
  Clapperboard,
  Download,
  FileText,
  Images,
  Music,
  Podcast,
  Scissors,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { QUICK_PROFILES } from "@arroxy/contract/writes";
import { Button } from "@/components/ui/button";
import { OneLine } from "@/components/coded";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { type Profile, type ProfileGroup, useStore } from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useValueText } from "@/screens/choices/words";
import { useEdit } from "@/view/edit";
import { useEditLayer } from "@/view/editLayer";
import { useGo } from "@/view/nav";
import { useQuickProfiles } from "@/view/quickProfiles";
import { activeProfileOf, profileName, shownProfilesOf } from "@/view/profile";
import { groupName, profilesByGroup } from "@/view/profileGroups";
import { unmarked } from "@/lib/direction";
import { ProfileArrow, ProfileTile } from "@/screens/queue/AddTiles";
import { PinProfile } from "./PinProfile";
import {
  insideSwitch,
  isWhere,
  textSwitch,
  whereOf,
  whereRow,
  whereSwitches,
} from "@/view/subtitlesWhere";
import { choiceName, choiceNames } from "@/view/value";

/** The icon codes the core accepts, in the order the icon picker lists them. */
export const iconCodes = [
  "controls",
  "download",
  "video",
  "captions",
  "audio",
  "music",
  "podcast",
  "classes",
  "clip",
  "archive",
  "images",
  "documents",
] as const;
const icons: Readonly<Record<(typeof iconCodes)[number], LucideIcon>> = {
  controls: SlidersHorizontal,
  download: Download,
  video: Clapperboard,
  captions: Captions,
  audio: AudioLines,
  music: Music,
  podcast: Podcast,
  classes: BookOpen,
  clip: Scissors,
  archive: Archive,
  images: Images,
  documents: FileText,
};
/** A profile's icon as the core says it shows, by the contract's icon code; one it lacks shows the controls icon. */
export const profileIcon = (p: Profile): LucideIcon => iconByCode(p.icon);
/** The icon an icon code draws; no code, or one this client lacks, draws the controls icon. */
export const iconByCode = (code: string | undefined): LucideIcon =>
  icons[code as (typeof iconCodes)[number]] ?? SlidersHorizontal;

type Chosen = { readonly value?: unknown; readonly source?: string };
/** The choices a profile sets, in the core's order; one given way to the layers below is no value it makes. */
const setsOf = (p: Profile) => {
  const layer = p.layer as Readonly<Record<string, Chosen | undefined>>;
  // One set alone stands for itself: what they come to is for the layers beneath to say too.
  const on = (k: string) => layer[k]?.value === true;
  const both = [whereRow, insideSwitch].every((k) => typeof layer[k]?.value === "boolean");
  const none = JSON.stringify(layer["subtitles.languages"]?.value) === "[]";
  const place = both && !none ? whereOf(on(whereRow), on(insideSwitch), on(textSwitch)) : undefined;
  // Those that say where subtitles go are one line, and off is the subtitles'.
  const off = both && !whereSwitches.some(on);
  const said: Readonly<Record<string, Chosen | undefined>> = {
    ...layer,
    ...(off ? { "subtitles.languages": { ...layer[whereRow]!, value: [] } } : {}),
  };
  return Object.entries(said).flatMap(([k, l]): ReadonlyArray<readonly [string, Chosen]> => {
    if (l?.value === undefined || l.value === "inherit") return [];
    if (!(whereSwitches as ReadonlyArray<string>).includes(k)) return [[k, l]];
    if (none) return [];
    if (!both) return [[k, l]];
    return place === undefined || k !== whereRow ? [] : [[k, { ...l, value: place }]];
  });
};

/**
 * What a profile of the user's own makes, in a few words: its kind and its
 * height, where it sets them, less what its name or `heading`, the group it
 * is listed under, already says.  Nothing of a built-in one, whose name says it.
 */
function useSummary() {
  const x = useText();
  const show = useValueText();
  return (p: Profile, heading: ProfileGroup | undefined) => {
    if (p.builtIn) return "";
    const sets = new Map(setsOf(p));
    const said = [profileName(x.t, p), ...(heading ? [groupName(x.t, heading)] : [])].map((w) =>
      unmarked(w).toLocaleLowerCase(x.lang),
    );
    const parts = (["kind", "quality.height"] as const)
      .flatMap((k) => {
        const value = sets.get(k)?.value;
        // A group as Arroxy ships it is a kind by its code, whose words may differ from the
        // kind's own, as Polish's do.
        const isGroup =
          k === "kind" && heading?.spec.name === undefined && heading?.starting === value;
        return value === undefined || isGroup ? [] : [show(k, value)];
      })
      .filter((part) => !said.some((w) => w.includes(unmarked(part).toLocaleLowerCase(x.lang))));
    return x.joined(parts);
  };
}

/** The dot a built-in carries once the user has changed it, as the Profiles list marks it. */
function ChangedDot({ label }: { label: string }) {
  return (
    <span role="img" aria-label={label} className="size-1.5 shrink-0 rounded-full bg-primary" />
  );
}

export function ProfileSwitcher({
  own,
  grouped = false,
  tile,
  onOpenChange,
  trigger,
  foot,
}: {
  /**
   * The caller's own button to open it, such as the second half of
   * Explore's split Download, which a button group joins to the first.
   */
  trigger?: ReactElement | undefined;
  /** More buttons for the footer, after New profile. */
  foot?: ReactNode;
  /** Hears the popover open and close. */
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** The popover lists the profiles by group, in columns, and its button is the profile alone. */
  grouped?: boolean | undefined;
  /**
   * Its button is the add bar's: the profile's tile, or the `arrow` after the
   * quick profiles.  Either names where the profile came from (`own.chip`)
   * only to screen readers, as the line under it says it.
   */
  tile?: "whole" | "arrow" | undefined;
  /** The profile, a key, and what a pick does. */
  own: {
    readonly value: string;
    readonly onPick: (profile: string) => void;
    /** How many downloads the pick covers, when counted; the popover says so. */
    readonly downloads?: number | undefined;
    /**
     * Where the profile came from, after its name on the button.
     */
    readonly chip?: { readonly text: string; readonly site: boolean } | undefined;
    /** The popover's title and what a pick reaches, in place of the counted ones. */
    readonly title?: string | undefined;
    readonly scope?: ReactNode;
  };
}) {
  const s = useStore();
  const save = useEdit();
  const x = useText();
  const go = useGo();
  const summary = useSummary();
  const show = useValueText();
  const [open, setOpenState] = useState(false);
  const setOpen = (o: boolean) => {
    setOpenState(o);
    onOpenChange?.(o);
  };
  const grid = useRef<HTMLDivElement>(null);
  const edit = useEditLayer();
  const quick = useQuickProfiles() !== undefined;
  const shown = shownProfilesOf(s.profiles);
  const inUse = activeProfileOf(s.profiles, own.value);
  const choose = (key: string) => {
    own.onPick(key);
    setOpen(false);
  };
  if (inUse === undefined) return null;
  const p = inUse;
  const Icon = profileIcon(p);
  const name = profileName(x.t, p);
  const changed = x.t("switcher.modified");
  // One sentence a translator can order, holding the name the button shows (WCAG 2.5.3).
  const label = own.chip
    ? x.t("switcher.labelFrom", { profile: name, from: own.chip.text })
    : x.t("switcher.label", { profile: name });
  const card = (on: boolean) =>
    grouped
      ? cn(
          "h-auto min-h-9 min-w-0 flex-1 shrink justify-start gap-2.5 px-2 py-1 text-start font-normal whitespace-normal",
          on && "bg-primary/10 hover:bg-primary/15",
        )
      : cn(
          "h-full w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start",
          on && "border-primary bg-primary/5",
        );
  // `heading`: the group named over it, where the list has headings.
  const item = (q: Profile, heading?: ProfileGroup) => {
    const QIcon = profileIcon(q);
    const on = q === p;
    const qName = profileName(x.t, q);
    const sets = setsOf(q);
    const adds = summary(q, heading);
    return (
      <li key={q.ref.key} className={cn(grouped && "group/pin flex items-center gap-0.5")}>
        <Tooltip disableHoverablePopup>
          <TooltipTrigger
            render={
              <Button
                size={grouped ? "default" : "block"}
                variant={grouped ? "ghost" : "outline"}
                aria-pressed={on}
                onClick={() => choose(q.ref.key)}
                className={card(on)}
              />
            }
          >
            <QIcon className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              {/* The name takes its room first, on lines of its own where it needs them: what it
                  adds is what gets cut. */}
              <bdi className="max-w-full shrink-0 font-medium [overflow-wrap:anywhere]">
                {qName}
              </bdi>
              {adds ? (
                <span className="min-w-0 truncate text-xs text-muted-foreground">{adds}</span>
              ) : null}
            </span>
            {q.builtIn && q.modified ? <ChangedDot label={changed} /> : null}
            {on ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : null}
          </TooltipTrigger>
          {/* Beside the card, flipping to the other side where there is no room:
            below, it would cover the cards under it; above, the first row's would
            cover the sentence that says whom the pick reaches. */}
          <TooltipContent
            side="inline-end"
            className="max-w-sm flex-col items-start gap-1.5 p-3 text-start"
          >
            <p className="font-medium">{qName}</p>
            {/* The row's dot, named in words (DESIGN.md, "Compact state markers"). */}
            {q.builtIn && q.modified ? (
              <p className="flex items-center gap-1.5">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
                {x.t("profiles.modified")}
              </p>
            ) : null}
            {sets.length ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
                {sets.map(([k, l]) => (
                  <div key={k} className="contents">
                    <dt className="opacity-70">
                      {isWhere(l.value) ? choiceNames(x, [k])[0] : choiceName(x, k)}
                    </dt>
                    <dd className="flex items-center gap-1.5">
                      {show(k as Parameters<typeof show>[0], l.value)}
                      {l.source === "set" && q.builtIn ? <ChangedDot label={changed} /> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <p className="opacity-70">
              {x.t(sets.length ? "switcher.restDefaults" : "switcher.setsNothing")}
            </p>
          </TooltipContent>
        </Tooltip>
        {grouped ? <PinProfile p={q} /> : null}
      </li>
    );
  };
  // The groups Profiles arranges, every one open here, an empty one left out.
  const groups = profilesByGroup(s.profileGroups, shown, { hideEmpty: true });
  const popover = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          trigger ??
          (tile === "arrow" ? (
            <ProfileArrow label={label} />
          ) : tile === "whole" ? (
            <ProfileTile icon={Icon} value={name} site={own.chip?.site === true} label={label} />
          ) : grouped ? (
            <Button
              data-names
              variant="ghost"
              className={cn(
                "h-8 min-w-0 shrink justify-start gap-2 px-2 text-start aria-expanded:bg-muted",
                own.chip?.site === true && "rounded-full border border-site/50 bg-site/5",
              )}
            />
          ) : (
            // A picker of one value is a field: 8 px corners (DESIGN.md, Shapes).
            <Button
              variant="outline"
              className="min-w-0 flex-1 shrink justify-start gap-2 rounded-md border-field px-3 text-start font-normal"
            />
          ))
        }
      >
        {tile ? undefined : trigger ? (
          <ChevronDown aria-hidden />
        ) : (
          <>
            {/* The button's name; the shown parts are its picture. */}
            <span className="sr-only">{label}</span>
            <Icon className="size-4 shrink-0 text-primary" aria-hidden />
            <OneLine className="min-w-0 font-medium" aria-hidden>
              {name}
            </OneLine>
            {own.chip ? (
              <span
                aria-hidden
                className={cn(
                  "shrink-0 truncate rounded-full border px-1.5 text-xs leading-[calc(5/3)]",
                  own.chip.site
                    ? "border-site/50 text-site"
                    : "border-border text-muted-foreground",
                )}
              >
                <bdi dir="auto">{own.chip.text}</bdi>
              </span>
            ) : null}
            {grouped ? null : <span className="flex-1" />}
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </>
        )}
      </PopoverTrigger>
      {/* Focus starts on the grid itself, not its first card, whose tooltip
            would open over the sentence above it before anyone asked. */}
      <PopoverContent
        ref={grid}
        initialFocus={grid}
        align={tile === "arrow" ? "end" : "start"}
        capped
        className="@container/pick w-[min(43rem,calc(100vw-2rem))] gap-0 overflow-hidden p-0"
      >
        {/* Only the body scrolls, so the footer below covers no card. */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <PopoverHeader>
            <PopoverTitle>{own.title ?? x.t("switcher.title")}</PopoverTitle>
            <PopoverDescription>
              {own.scope !== undefined
                ? own.scope
                : own.downloads === undefined
                  ? x.t("switcher.scopeSome")
                  : x.t("switcher.scopeOne", { count: own.downloads })}{" "}
              {grouped && quick ? `${x.t("quick.hint", { most: QUICK_PROFILES })} ` : null}
              <Button
                variant="link"
                className="h-auto min-h-0 p-0 text-xs underline decoration-primary/50"
                onClick={() => {
                  setOpen(false);
                  edit("defaults");
                }}
              >
                {x.t("switcher.editDefaults")}
              </Button>
            </PopoverDescription>
          </PopoverHeader>
          {grouped ? (
            // Three columns, two where it is narrow, each read down, a group kept whole.
            <div className="columns-2 gap-x-2 @lg/pick:columns-3">
              {groups.map((g) => (
                <section
                  key={g.key}
                  aria-label={g.group ? groupName(x.t, g.group) : undefined}
                  className="mb-2.5 flex break-inside-avoid flex-col gap-0.5"
                >
                  {g.group ? (
                    <p aria-hidden className="px-2 text-xs font-medium text-muted-foreground">
                      {groupName(x.t, g.group)}
                    </p>
                  ) : null}
                  <ul className="grid gap-0.5">{g.profiles.map((q) => item(q, g.group))}</ul>
                </section>
              ))}
            </div>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,calc(11.5rem*var(--words))),1fr))] gap-2">
              {shown.map((q) => item(q))}
            </ul>
          )}
        </div>
        {/* Stays in sight below the body, which scrolls in a short window. */}
        <div className="flex shrink-0 flex-wrap gap-2 border-t bg-popover p-3">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setOpen(false);
              edit({ profile: p.ref.key });
            }}
          >
            <Pencil aria-hidden />
            {x.t("switcher.edit", { profile: name })}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setOpen(false);
              go("profiles");
            }}
          >
            <Settings2 aria-hidden />
            {x.t("switcher.manage")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="ms-auto"
            onClick={() =>
              void save([
                {
                  ref: { _tag: "profile" },
                  patch: { name: x.t("profiles.newName"), choices: {} },
                } as never,
              ]).then((r) => {
                const made = r?.results.find((q) => q.created)?.created as
                  | { key?: string }
                  | undefined;
                setOpen(false);
                if (made?.key) go("profiles", { profile: made.key });
              })
            }
          >
            <Plus aria-hidden />
            {x.t("switcher.new")}
          </Button>
          {foot}
        </div>
      </PopoverContent>
    </Popover>
  );
  // A caller's own trigger sits straight in its button group, which squares the
  // inner corners of its children and of nothing deeper.
  // Never wider than its place, so a long name is cut before its arrow.
  return trigger || tile ? (
    popover
  ) : (
    <div className="flex max-w-full min-w-0 items-center">{popover}</div>
  );
}

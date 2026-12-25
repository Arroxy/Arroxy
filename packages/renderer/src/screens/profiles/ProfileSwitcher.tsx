// The profile new downloads use on this device, as the add panel shows it
// (Explore's split button has its own): its name, where it saves, and a grid to
// switch to another. Your defaults are reached from the intro line, not
// offered as a card. A
// card is its icon and name; hovering it says what picking it changes. The
// grid's footer edits the one in use. Switching changes this
// device's active profile, which the shortcut and the tray's download use
// too, so the grid says so. Given `own`, it holds one download's profile
// instead, as the paste bar's, Explore's and the playlist chooser's do, and
// leaves the device's alone; the bar's button also says where the profile
// came from (`own.chip`), wearing the site's mark when it is the site's.
// The paste bar's settings line shows it as a plain button, the profile
// alone, and its popover holds the paste's one-time changes beside a list
// of the profiles (`once`).
import { Check, ChevronDown, Folder, Pencil, Plus, Settings2 } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { OneLine, PathEnd } from "@/components/coded";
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
import { codeKey } from "@arroxy/client/text";
import { useValueText } from "@/screens/choices/words";
import { useEdit } from "@/view/edit";
import { useEditLayer } from "@/view/editLayer";
import { useGo } from "@/view/nav";
import type { Saved } from "@/view/paste";
import { activeProfileOf, profileName, shownProfilesOf } from "@/view/profile";
import { groupName, profilesByGroup } from "@/view/profileGroups";
import { unmarked } from "@/lib/direction";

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
const setsOf = (p: Profile) =>
  Object.entries(p.layer as Readonly<Record<string, Chosen | undefined>>).flatMap(([k, l]) =>
    l?.value === undefined || l.value === "inherit" ? [] : [[k, l] as const],
  );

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
  saves,
  defaultsInPlace,
  onPick,
  own,
  once,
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
  /**
   * The one-time changes the popover shows beside the profiles, the
   * settings line's, given a way to close the popover: its button is then
   * the profile alone, with no folder.
   */
  once?: ((close: () => void) => ReactNode) | undefined;
  /**
   * Where this profile saves for what is being added, as `plan` says, each
   * folder once: the bar says one, or how many, and the grid lists them with
   * the folders the core has for them.
   */
  saves?: ReadonlyArray<Saved> | undefined;
  /** The screen shows your defaults in place, so the intro doesn't link to them. */
  defaultsInPlace?: boolean | undefined;
} & (
  | {
      /** Hears each pick, after it becomes this device's: a profile's key. */
      onPick?: (profile: string) => void;
      own?: undefined;
    }
  | {
      onPick?: undefined;
      /** One download's profile, a key, and what a pick does in its place. */
      own: {
        readonly value: string;
        readonly onPick: (profile: string) => void;
        /** How many downloads the pick covers, when counted; the popover says so. */
        readonly downloads?: number | undefined;
        /** Where the profile came from, after its name on the button. */
        /** `quiet`: named only to screen readers, where something beside the button says it, as the add bar's Remember box does. */
        readonly chip?:
          | { readonly text: string; readonly site: boolean; readonly quiet?: boolean }
          | undefined;
        /** The popover's title and what a pick reaches, in place of the counted ones. */
        readonly title?: string | undefined;
        readonly scope?: ReactNode;
      };
    }
)) {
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
  const shown = shownProfilesOf(s.profiles);
  const inUse = activeProfileOf(s.profiles, own ? own.value : s.prefs.activeProfile);
  const choose = (key: string) => {
    if (own) own.onPick(key);
    else {
      s.setPrefs({ activeProfile: key });
      onPick?.(key);
    }
    setOpen(false);
  };
  if (inUse === undefined) return null;
  const p = inUse;
  const Icon = profileIcon(p);
  const name = profileName(x.t, p);
  const changed = x.t("switcher.modified");
  const card = (on: boolean) =>
    once
      ? cn(
          "h-auto min-h-9 w-full justify-start gap-2.5 px-2 py-1 font-normal whitespace-normal",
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
      <li key={q.ref.key}>
        <Tooltip disableHoverablePopup>
          <TooltipTrigger
            render={
              <Button
                size={once ? "default" : "block"}
                variant={once ? "ghost" : "outline"}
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
                      {x.t(codeKey("value", `ChoiceKey.${k}`), { defaultValue: k })}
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
      </li>
    );
  };
  // The groups Profiles arranges, every one open here, an empty one left out.
  const groups = profilesByGroup(s.profileGroups, shown, { hideEmpty: true });
  // The line's button says the profile alone: the line says the rest.
  const said = once ? undefined : saves;
  const popover = (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          trigger ??
          (once ? (
            <Button
              data-names
              variant="ghost"
              className={cn(
                "h-8 min-w-0 shrink justify-start gap-2 px-2 text-start aria-expanded:bg-muted",
                own?.chip?.site === true &&
                  !own.chip.quiet &&
                  "rounded-full border border-site/50 bg-site/5",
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
        {trigger ? (
          <ChevronDown aria-hidden />
        ) : (
          <>
            {/* One sentence a translator can order, holding the name and
              folder the button shows (WCAG 2.5.3); the shown parts are its
              picture. */}
            <span className="sr-only">
              {own?.chip
                ? x.t("switcher.labelFrom", { profile: name, from: own.chip.text })
                : said?.length === 1
                  ? x.t("switcher.labelSaves", {
                      profile: name,
                      folder: x.name.homeShort(said[0]!.short),
                    })
                  : said?.length
                    ? x.t("switcher.labelSavesMany", { profile: name, count: said.length })
                    : x.t("switcher.label", { profile: name })}
            </span>
            <Icon className="size-4 shrink-0 text-primary" aria-hidden />
            <OneLine className="shrink-0 font-medium" aria-hidden>
              {name}
            </OneLine>
            {own?.chip && !own.chip.quiet ? (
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
            {said?.length ? (
              <span
                className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground max-lg:hidden"
                aria-hidden
              >
                <Folder className="size-3.5 shrink-0" />
                {said.length === 1 && said[0]!.path ? (
                  <PathEnd path={said[0]!.full} />
                ) : (
                  <bdi dir="ltr" className="truncate">
                    {said.length === 1
                      ? said[0]!.short
                      : x.t("switcher.savesMany", { count: said.length })}
                  </bdi>
                )}
              </span>
            ) : null}
            {once ? null : <span className="flex-1" />}
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </>
        )}
      </PopoverTrigger>
      {/* Focus starts on the grid itself, not its first card, whose tooltip
            would open over the folders listed above it before anyone asked. */}
      <PopoverContent
        ref={grid}
        initialFocus={grid}
        align="start"
        capped
        className={cn(
          "@container/pick gap-0 overflow-hidden p-0",
          once ? "w-[min(42rem,calc(100vw-2rem))]" : "w-[min(40rem,calc(100vw-2rem))]",
        )}
      >
        {/* Only the body scrolls, so the footer below covers no card. */}
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
          <PopoverHeader>
            <PopoverTitle>{own?.title ?? x.t("switcher.title")}</PopoverTitle>
            <PopoverDescription>
              {own?.scope !== undefined
                ? own.scope
                : own
                  ? own.downloads === undefined
                    ? x.t("switcher.scopeSome")
                    : x.t("switcher.scopeOne", { count: own.downloads })
                  : x.t("switcher.scope")}
              {defaultsInPlace ? null : (
                <>
                  {" "}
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
                </>
              )}
            </PopoverDescription>
          </PopoverHeader>
          {/* The bar's folder is cut, so the whole of each, with the folder
              the core has for its place, is said here, where keys reach. */}
          {said?.length ? (
            <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {x.t(said.length === 1 ? "switcher.savesTo" : "switcher.savesToMany", {
                  count: said.length,
                })}
              </span>
              <ul className="flex flex-col gap-0.5">
                {said.map((f) => (
                  <li key={f.full}>
                    <bdi dir="ltr" className="break-all">
                      {f.full}
                    </bdi>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {/* With the one-time changes, the profiles are a column beside them where the popover is wide, and above them where it isn't. */}
          <div className={cn("flex flex-col gap-3", once && "@xl/pick:flex-row")}>
            {once ? (
              <div className="flex flex-col gap-2.5 @xl/pick:w-64 @xl/pick:shrink-0 @xl/pick:border-e @xl/pick:pe-3">
                {groups.map((g) => (
                  <section
                    key={g.key}
                    aria-label={g.group ? groupName(x.t, g.group) : undefined}
                    className="flex flex-col gap-0.5"
                  >
                    {g.group ? (
                      <p aria-hidden className="px-2 text-xs font-medium text-muted-foreground">
                        {groupName(x.t, g.group)}
                      </p>
                    ) : null}
                    <ul className="grid grid-cols-2 gap-0.5 @xl/pick:grid-cols-1">
                      {g.profiles.map((q) => item(q, g.group))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,calc(11.5rem*var(--words))),1fr))] gap-2">
                {shown.map((q) => item(q))}
              </ul>
            )}
            {once ? (
              <div className="flex min-w-0 flex-1 flex-col border-t pt-3 @xl/pick:border-t-0 @xl/pick:pt-0">
                {once(() => setOpen(false))}
              </div>
            ) : null}
          </div>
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
  return trigger ? popover : <div className="flex min-w-0 items-center">{popover}</div>;
}

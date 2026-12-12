// The add bar's profile and its sites (ARCHITECTURE.md, Adds and
// subscriptions, "Which profile a link gets"): the picker picks a profile
// for this paste's downloads only; the Remember box beside it means "the
// profile shown is the site's", so ticking it keeps the shown profile as
// each of the paste's sites' own, in the add's own write, and unticking
// forgets it; the line under the bar says which profile applies and why.
// Where the paste's sites give different profiles, or only some remember
// one, the picker says Per site and its popover sets or forgets each
// site's, the box then only saying how many remember theirs.
import { type ReactNode } from "react";
import { ChevronDown, Info, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { type Profile, useStore } from "@/store";
import { useGo } from "@/view/nav";
import { activeProfileOf, profileName, shownProfilesOf } from "@/view/profile";
import type { PasteSite, ProfileLine } from "@/view/siteProfile";
import { profileIcon } from "@/screens/profiles/ProfileSwitcher";

/** A profile's name by its key, the key itself for one this window doesn't know. */
function useNameOf() {
  const s = useStore();
  const x = useText();
  return (key: string | undefined) => {
    const p = s.profiles.find((q) => q.ref.key === key);
    return p ? profileName(x.t, p) : (key ?? "");
  };
}

/** The sites by their hosts, as one list in the window's language. */
const hostsText = (lang: string, sites: ReadonlyArray<PasteSite>) =>
  new Intl.ListFormat(lang, { type: "unit" }).format(sites.map((s) => s.host));

/**
 * The downloads a pick covers: a count, else "list" for a list's link, whose
 * entries aren't counted until it is looked up.
 */
export type Covers = number | "list";

/** `covers` as the catalog's `of` and `count` read it: every message about what a pick covers takes both. */
export const coversValues = (covers: Covers) =>
  covers === "list" ? { of: "list", count: 0 } : { of: "count", count: covers };

/** The picker's chip: where the shown profile came from. */
export function useChip() {
  const x = useText();
  return (line: Extract<ProfileLine, { kind: "one" }>) =>
    line.from === "site"
      ? {
          text:
            line.sites.length === 1
              ? line.sites[0]!.host
              : x.t("add.site.chipSites", { count: line.sites.length }),
          site: true,
        }
      : {
          text: x.t(line.from === "download" ? "add.site.chipDownload" : "add.site.chipYours"),
          site: false,
        };
}

/**
 * What the picker's popover says a pick reaches; `canRemember`: the box
 * beside the picker can be ticked, so the popover may point to it.
 */
export function useScope() {
  const x = useText();
  return (line: ProfileLine, downloads: Covers, canRemember: boolean) => ({
    title: x.t("add.site.title", coversValues(downloads)),
    scope:
      line.sites.length === 0 || !canRemember
        ? x.t("add.site.scopeNoSite", coversValues(downloads))
        : line.sites.length === 1
          ? x.t("add.site.scopeOne", { ...coversValues(downloads), site: line.sites[0]!.host })
          : x.t("add.site.scopeMany", coversValues(downloads)),
  });
}

/**
 * The Remember box beside the picker: unticked, ticking it keeps the shown
 * profile for each site (`onRemember`); ticked, unticking forgets it on
 * each (`onForget`); for a mix, read-only. Disabled while `enabled` is
 * false: before the paste's add exists, and while the line is about links
 * typed but not pasted.
 */
export function RememberBox({
  line,
  enabled,
  onRemember,
  onForget,
}: {
  line: ProfileLine;
  enabled: boolean;
  onRemember: () => void;
  onForget: (sites: ReadonlyArray<PasteSite>) => void;
}) {
  const x = useText();
  if (line.box === undefined || line.sites.length === 0) return null;
  const many = line.sites.length > 1;
  const kept = line.sites.filter((s) => s.from === "site");
  const label =
    line.box === "some"
      ? x.t("add.site.rememberedSome", { count: line.sites.length, kept: kept.length })
      : line.box === "on"
        ? many
          ? x.t("add.site.rememberedMany", { count: line.sites.length })
          : x.t("add.site.remembered", { site: line.sites[0]!.host })
        : many
          ? x.t("add.site.rememberMany", { count: line.sites.length })
          : x.t("add.site.remember", { site: line.sites[0]!.host });
  return (
    <Label
      row
      className={cn("min-w-0 shrink", (!enabled || line.box === "some") && "text-muted-foreground")}
    >
      <Checkbox
        checked={line.box === "on"}
        indeterminate={line.box === "some"}
        disabled={!enabled || line.box === "some"}
        onCheckedChange={(on) => (on ? onRemember() : onForget(kept))}
      />
      <span className="min-w-0">{label}</span>
      {many && line.box === "off" ? (
        <span className="truncate text-xs text-muted-foreground max-md:hidden">
          <bdi dir="ltr">{hostsText(x.lang, line.sites)}</bdi>
        </span>
      ) : null}
    </Label>
  );
}

/**
 * The line under the bar: which profile applies and why. `yours`: the
 * device's profile, which Profiles sets. Sites are counted where the line
 * is about sites, downloads where it is about what a pick covers. It
 * points to the box only while the box can be ticked (`canRemember`).
 * `embeddedFrom`: where a one-site paste's page embeds its media from,
 * which the line says follows the page.
 */
export function ProfileWhy({
  line,
  yours,
  downloads,
  canRemember,
  embeddedFrom,
}: {
  line: ProfileLine;
  yours: string | undefined;
  canRemember: boolean;
  embeddedFrom?:
    | { readonly host: string; readonly entryWord: string; readonly page: string }
    | undefined;
  /** The downloads the paste's profile covers, as the picker counts them. */
  downloads: Covers;
}) {
  const x = useText();
  const go = useGo();
  const nameOf = useNameOf();
  if (line.kind === "one" && line.profile === undefined) return null;
  const strong = (text: string) => <span className="font-medium text-foreground">{text}</span>;
  const say = (key: string, values: Record<string, unknown>, profile?: string): ReactNode => {
    // The profile's name is drawn bold where the catalog puts it.
    const parts = x.t(key, { ...values, profile: "\u0001" }).split("\u0001");
    return parts.flatMap((part, i) =>
      i === 0 ? [part] : [<span key={i}>{strong(profile ?? "")}</span>, part],
    );
  };
  let text: ReactNode;
  let toProfiles = false;
  if (line.kind === "perSite")
    text = x.t("add.site.whyPerSite", {
      sites: new Intl.ListFormat(x.lang, { type: "unit" }).format(
        line.sites.map((s) =>
          x.t(s.from === "site" ? "add.site.siteGets" : "add.site.siteGetsYours", {
            site: s.host,
            profile: nameOf(s.profile),
          }),
        ),
      ),
    });
  else {
    const name = nameOf(line.profile);
    const one = line.sites.length === 1 ? line.sites[0] : undefined;
    const sites = line.sites.length;
    const count = coversValues(downloads);
    if (line.from === "yours") {
      toProfiles = true;
      text =
        sites > 1 ? say("add.site.whyYoursMany", count, name) : say("add.site.whyYours", {}, name);
    } else if (line.from === "site")
      text =
        sites > 1
          ? say("add.site.whySiteMany", { count: sites }, name)
          : say("add.site.whySite", { site: one?.host ?? "" }, name);
    else if (one?.remembered !== undefined && one.remembered !== line.profile)
      text = say(
        canRemember ? "add.site.whyException" : "add.site.whyExceptionKept",
        { ...count, site: one.host, kept: nameOf(one.remembered) },
        name,
      );
    else
      text = say(
        sites > 1
          ? "add.site.whyDownloadMany"
          : sites === 1
            ? "add.site.whyDownload"
            : "add.site.whyDownloadNoSite",
        { ...count, site: one?.host ?? "", yours: nameOf(yours) },
        name,
      );
  }
  const page = line.kind === "one" && line.sites.length === 1 ? embeddedFrom?.page : undefined;
  return (
    <p className="flex items-start gap-1.5 border-t px-3 py-1.5 text-xs text-muted-foreground">
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
      <span>
        {text}
        {page !== undefined && embeddedFrom !== undefined
          ? ` ${x.t("add.site.embedFollows", { page, host: embeddedFrom.host, word: embeddedFrom.entryWord })}`
          : null}
        {toProfiles ? (
          <>
            {" "}
            <Button variant="link" className="h-auto p-0 text-xs" onClick={() => go("profiles")}>
              {x.t("add.site.setInProfiles")}
            </Button>
          </>
        ) : null}
      </span>
    </p>
  );
}

/** A site's profile as a menu of every profile shown in pickers. */
function SiteProfileMenu({
  site,
  profiles,
  onSite,
}: {
  site: PasteSite;
  profiles: ReadonlyArray<Profile>;
  onSite: (site: PasteSite, profile: string | null) => void;
}) {
  const x = useText();
  const nameOf = useNameOf();
  const p = profiles.find((q) => q.ref.key === site.profile);
  const Icon = p ? profileIcon(p) : Layers;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className={cn(
              "min-w-0 justify-start gap-2 rounded-full font-normal",
              site.from === "site" && "border-site/50 bg-site/5",
            )}
            aria-label={x.t("add.site.siteMenu", {
              site: site.host,
              profile: nameOf(site.profile),
            })}
          />
        }
      >
        <Icon aria-hidden className="size-4 text-primary" />
        <bdi className="truncate">{nameOf(site.profile)}</bdi>
        <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-auto min-w-56">
        <DropdownMenuRadioGroup
          value={site.from === "site" ? site.profile : ""}
          onValueChange={(v) => onSite(site, v as string)}
        >
          {profiles.map((q) => (
            <DropdownMenuRadioItem key={q.ref.key} value={q.ref.key}>
              {profileName(x.t, q)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Per site: the picker where the paste's sites give different profiles.
 * Each site's row sets the profile it remembers, or forgets it; a profile
 * picked below is for all the paste's downloads, this paste only.
 */
export function PerSitePicker({
  line,
  downloads,
  onSite,
  onPick,
  onOpenChange,
}: {
  line: Extract<ProfileLine, { kind: "perSite" }>;
  downloads: Covers;
  onSite: (site: PasteSite, profile: string | null) => void;
  onPick: (profile: string) => void;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const s = useStore();
  const x = useText();
  const shown = shownProfilesOf(s.profiles);
  const kept = line.sites.filter((q) => q.from === "site").length;
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            className="h-8 min-w-0 shrink justify-start gap-2 rounded-full border border-site/50 bg-site/5 px-2 text-start aria-expanded:bg-muted"
          />
        }
      >
        <Layers aria-hidden className="size-4 shrink-0 text-site" />
        <span className="font-medium">{x.t("add.site.perSite")}</span>
        <span className="shrink-0 rounded-full border border-site/50 px-1.5 text-xs leading-5 text-site">
          {x.t("add.site.keptCount", { count: kept })}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(36rem,calc(100vw-2rem))] gap-3 p-3">
        <PopoverHeader>
          <PopoverTitle>{x.t("add.site.perSiteTitle")}</PopoverTitle>
          <PopoverDescription>
            {x.t("add.site.perSiteScope", coversValues(downloads))}
          </PopoverDescription>
        </PopoverHeader>
        <ul className="flex flex-col gap-1">
          {line.sites.map((site) => (
            <li
              key={site.key}
              className="grid grid-cols-[minmax(0,1fr)_auto_6rem_auto] items-center gap-3"
            >
              <bdi dir="ltr" className="truncate text-sm">
                {site.host}
              </bdi>
              <SiteProfileMenu site={site} profiles={shown} onSite={onSite} />
              <span className="text-xs text-muted-foreground">
                {x.t(site.from === "site" ? "add.site.rememberedShort" : "add.site.chipYours")}
              </span>
              {site.from === "site" ? (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={x.t("sites.forgetFor", { site: site.host })}
                  onClick={() => onSite(site, null)}
                >
                  {x.t("add.site.forget")}
                </Button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
        <div className="border-t pt-2">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
              {x.t("add.site.oneForAll", coversValues(downloads))}
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-auto min-w-56">
              <DropdownMenuRadioGroup value="" onValueChange={(v) => onPick(v as string)}>
                {shown.map((q) => (
                  <DropdownMenuRadioItem key={q.ref.key} value={q.ref.key}>
                    {profileName(x.t, q)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The device's own profile: what "your profile" names. */
export function useYours() {
  const s = useStore();
  return activeProfileOf(s.profiles, s.prefs.activeProfile)?.ref.key;
}

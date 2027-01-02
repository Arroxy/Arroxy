// The add bar's profile and why its links get it (ARCHITECTURE.md, Adds and
// subscriptions, "Which profile a link gets"): the picker picks a profile for
// this paste's downloads only.  The line under it then offers to keep that
// pick for more: the links' site, or the line of the list they came by; with
// no pick it says which line gave them the profile and leads to it.  Where the
// paste's links get different profiles the picker says so, and its popover
// sets or forgets each site's.
import { type ReactNode, useEffect, useRef } from "react";
import { ChevronDown, Info, Layers } from "lucide-react";
import { profileFromText } from "@arroxy/client/text";
import { OneLine } from "@/components/coded";
import { Button } from "@/components/ui/button";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useText } from "@/i18n";
import { ProfileArrow, ProfileTile } from "@/screens/queue/AddTiles";
import { cn } from "@/lib/utils";
import { type Profile, useStore } from "@/store";
import { useLinks, useShowLinks } from "@/view/links";
import { activeProfileOf, profileName, shownProfilesOf } from "@/view/profile";
import { type LineId, lineIdOf, type PasteSite, type ProfileLine } from "@/view/siteProfile";
import { profileIcon } from "@/screens/profiles/ProfileSwitcher";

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
  return (line: Extract<ProfileLine, { kind: "one" }>) => ({
    text:
      line.from === undefined
        ? x.t("add.site.chipSites", { count: line.sites.length })
        : line.from === "site"
          ? x.name.site(line.sites[0]?.key ?? "")
          : x.t(
              line.from === "download"
                ? "add.site.chipDownload"
                : line.from === "yours"
                  ? "add.site.chipYours"
                  : `links.line.${line.from}`,
            ),
    site: line.from === "site",
  });
}

/** What the picker's popover says a pick reaches. */
export function useScope() {
  const x = useText();
  return (downloads: Covers) => ({
    title: x.t("add.site.title", coversValues(downloads)),
    scope: x.t("add.site.scope", coversValues(downloads)),
  });
}

/**
 * `pick` for the links that show now, `of` naming them: a call once others do,
 * or none, picks nothing, so a toast's Undo never reaches a later paste.
 */
export function usePickFor(of: string, pick: (profile: string) => void) {
  const now = useRef<{ readonly of: string; readonly pick: (profile: string) => void }>(undefined);
  useEffect(() => {
    now.current = { of, pick };
    return () => {
      now.current = undefined;
    };
  });
  return (profile: string) => {
    if (now.current?.of === of) now.current.pick(profile);
  };
}

/**
 * Keeping a picked profile for more than this paste: `keep` gives the line
 * `id` the profile, and `back`, which takes the pick away, follows, so the
 * paste gets it from that line. A toast says what changed and offers Undo,
 * which puts the line and the pick back; where only links with no line of
 * their own changed, it offers to give every link that profile too.
 */
export function useKeepFor() {
  const s = useStore();
  const links = useLinks();
  return async (
    id: LineId,
    profile: string,
    paste: { readonly back: () => void; readonly pick: (profile: string) => void },
  ) => {
    const was = links.lineOf(id);
    const done = await links.set(id, { profile, on: true });
    if (done === undefined) return;
    paste.back();
    const own = links.sites.some((l) => l.on) || links.kinds.some((l) => l.on);
    const undo = () => {
      // First, so the paste no longer follows the line this changes back.
      paste.pick(profile);
      if (was !== undefined) void links.set(id, { profile: was.profile, on: was.on });
      else
        void s.edit([
          { ref: { _tag: "site", site: id.slice(5) }, patch: { profile: null } } as never,
        ]);
    };
    const values = {
      line: links.nameOfLine(id),
      profile: links.nameOf(profile),
    };
    s.toast(
      id === "yours" && !links.one && own
        ? {
            key: "links.keptRest",
            values,
            undo,
            also: { key: "links.useForEvery", run: () => void links.setOne(true) },
          }
        : { key: links.one ? "links.keptEvery" : "links.kept", values, undo },
    );
  };
}

/** The most sites the line names each with its profile; of more, it counts the links of each profile. */
const FEW_SITES = 3;
const byProfile = (sites: ReadonlyArray<PasteSite>) => {
  const counts = new Map<string, number>();
  for (const q of sites) counts.set(q.profile, (counts.get(q.profile) ?? 0) + q.links);
  return [...counts].toSorted(([, a], [, b]) => b - a);
};

const keepPart = "h-auto min-h-7 min-w-0 shrink py-1 text-xs whitespace-normal";

/** Stands in a text for the profile's name, which the line draws in its own way. */
const NAME = "\u0001";

/**
 * The line under the picker, once the bar has a link: why its links get the
 * profile shown, with Change, which opens the list at the line that gave it;
 * or, once the person picked one, what to use it for, this download first and
 * always on, and the way back. One place for both, as tall either way, so
 * nothing under it moves as a profile is picked. `embeddedFrom`: where a
 * one-site paste's page embeds its media from, which takes the page's profile.
 */
export function ProfileWhy({
  line,
  onKeep,
  onBack,
  embeddedFrom,
}: {
  line: ProfileLine;
  onKeep: (id: LineId) => void;
  onBack: () => void;
  embeddedFrom?:
    | { readonly host: string; readonly entryWord: string; readonly page: string }
    | undefined;
}) {
  const x = useText();
  const links = useLinks();
  const show = useShowLinks();
  if (line.sites.length === 0) return null;
  const strong = (text: string) => <span className="font-medium text-foreground">{text}</span>;
  const change = (ids: ReadonlyArray<LineId>) => (
    <Button
      variant="link"
      className="h-auto min-h-0 p-0 text-xs underline decoration-primary/50"
      onClick={() => show(ids)}
    >
      {x.t("links.change")}
    </Button>
  );
  const embed =
    line.kind === "one" && line.sites.length === 1 && embeddedFrom !== undefined
      ? x.t("add.site.embedSameProfile", {
          page: embeddedFrom.page,
          host: embeddedFrom.host,
          word: embeddedFrom.entryWord,
        })
      : undefined;
  const cameBy = line.sites.flatMap((q) => lineIdOf(q.from, q.key) ?? []);
  let body: ReactNode;
  if (line.kind === "one" && line.from === "download") {
    // With one profile for every link, that one is the only line that acts.
    const keeps = links.one ? line.keeps.filter((id) => id === "yours") : line.keeps;
    body = (
      <>
        {keeps.length ? (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span id="keep-for" className="flex min-w-0 max-w-full whitespace-pre">
              {/* A long name is cut, so that every choice stays in reach. */}
              {x
                .t("links.useFor", { profile: NAME })
                .split(NAME)
                .flatMap((part, i) => [
                  ...(i === 0
                    ? []
                    : [
                        <OneLine
                          key={i}
                          title={links.nameOf(line.profile ?? "")}
                          className="max-w-40 min-w-0 font-medium text-foreground"
                        >
                          {links.nameOf(line.profile ?? "")}
                        </OneLine>,
                      ]),
                  part,
                ])}
            </span>
            {/* One track at any width: in less room each part's words wrap. */}
            <ToggleGroup
              variant="outline"
              size="sm"
              className="max-w-full"
              aria-labelledby="keep-for"
              value={["this"]}
              onValueChange={(v) => {
                const to = v.find((k) => k !== "this");
                if (to !== undefined) onKeep(to as LineId);
              }}
            >
              <ToggleGroupItem value="this" className={keepPart}>
                {x.t("links.thisDownload")}
              </ToggleGroupItem>
              {keeps.map((id) => (
                <ToggleGroupItem key={id} value={id} className={keepPart}>
                  {links.one ? x.t("links.everyLink") : links.linksOf(id)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </span>
        ) : (
          <span>{x.t("links.onlyHere", { profile: links.nameOf(line.profile ?? "") })}</span>
        )}
        <Button size="xs" variant="outline" className="ms-auto" onClick={onBack}>
          {line.gets === undefined
            ? x.t("links.backToEach")
            : x.t("save.back", { profile: links.nameOf(line.gets) })}
        </Button>
      </>
    );
  } else
    body = (
      <p role="status">
        {line.kind === "perSite" ? (
          x.t("links.whyEach", {
            sites: x.lists({ type: "unit" }).format(
              line.sites.length <= FEW_SITES
                ? line.sites.map((q) =>
                    x.t("links.linkGets", {
                      site: x.name.site(q.key),
                      profile: links.nameOf(q.profile),
                    }),
                  )
                : byProfile(line.sites).map(([profile, count]) =>
                    x.t("links.profileCount", { profile: links.nameOf(profile), count }),
                  ),
            ),
          })
        ) : (
          <>
            {line.from === undefined
              ? strong(links.nameOf(line.profile ?? ""))
              : // The profile's name is drawn bold where the catalog puts it.
                profileFromText(x.t, links.one && line.from === "yours" ? "every" : line.from, {
                  profile: NAME,
                  site: x.name.site(line.sites[0]!.key),
                })
                  .split(NAME)
                  .flatMap((part, i) =>
                    i === 0
                      ? [part]
                      : [
                          <span key={i} className="font-medium text-foreground">
                            {links.nameOf(line.profile ?? "")}
                          </span>,
                          part,
                        ],
                  )}
          </>
        )}
        {". "}
        {change(cameBy)}
      </p>
    );
  return (
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1 px-1">{body}</div>
      {embed === undefined ? null : (
        <p role="note" className="flex items-start gap-1.5 px-1">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
          {embed}
        </p>
      )}
    </div>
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
  const { nameOf } = useLinks();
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
              site: x.name.site(site.key),
              profile: nameOf(site.profile),
            })}
          />
        }
      >
        <Icon aria-hidden className="size-4 text-primary" />
        <OneLine className="min-w-0">{nameOf(site.profile)}</OneLine>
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
 * Per link: the picker where the paste's links get different profiles. Each
 * row gives its site a line, or removes it; a profile picked below is for all
 * the paste's downloads, this paste only.
 */
export function PerSitePicker({
  line,
  downloads,
  onSite,
  onPick,
  onOpenChange,
  tile,
}: {
  /** Its button is the add bar's (`ProfileSwitcher`'s `tile`). */
  tile?: "whole" | "arrow" | undefined;
  line: Extract<ProfileLine, { kind: "perSite" }>;
  downloads: Covers;
  onSite: (site: PasteSite, profile: string | null) => void;
  onPick: (profile: string) => void;
  onOpenChange?: ((open: boolean) => void) | undefined;
}) {
  const s = useStore();
  const x = useText();
  const { nameOf } = useLinks();
  const shown = shownProfilesOf(s.profiles);
  return (
    <Popover onOpenChange={onOpenChange}>
      {tile === "arrow" ? (
        <PopoverTrigger
          render={
            <ProfileArrow label={x.t("switcher.label", { profile: x.t("add.site.perSite") })} />
          }
        />
      ) : tile === "whole" ? (
        <PopoverTrigger
          render={<ProfileTile icon={Layers} value={x.t("add.site.perSite")} site />}
        />
      ) : (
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
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </PopoverTrigger>
      )}
      <PopoverContent
        align={tile === "arrow" ? "end" : "start"}
        className="w-[min(36rem,calc(100vw-2rem))] gap-3 p-3"
      >
        <PopoverHeader>
          <PopoverTitle>{x.t("add.site.perSiteTitle")}</PopoverTitle>
          <PopoverDescription>
            {x.t("add.site.perSiteScope", coversValues(downloads))}
          </PopoverDescription>
        </PopoverHeader>
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
          {line.sites.map((site) => (
            <li
              key={`${site.key} ${site.from} ${site.profile}`}
              className="grid grid-cols-[minmax(0,1fr)_auto_6rem_auto] items-center gap-3"
            >
              <bdi className="truncate text-sm">{x.name.site(site.key)}</bdi>
              {/* One picked for its download keeps that whatever its site's line says: its own row changes it. */}
              {site.from === "download" ? (
                <OneLine className="text-sm">{nameOf(site.profile)}</OneLine>
              ) : (
                <SiteProfileMenu site={site} profiles={shown} onSite={onSite} />
              )}
              <span className="text-xs text-muted-foreground">
                {x.t(
                  site.from === "site"
                    ? "add.site.itsLine"
                    : site.from === "download"
                      ? "add.site.chipDownload"
                      : `links.line.${site.from}`,
                )}
              </span>
              {site.from === "site" ? (
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={x.t("links.remove", { line: x.name.site(site.key) })}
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

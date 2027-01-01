// The sidebar's top and its screens: the mascot and Arroxy's name, each
// screen with its count, then the Coming group; and, for the sidebar's foot,
// What Arroxy can do, the community's links and Settings.  The window draws them, and
// so do the demonstrations, which show the window as the user will see it.
// Both sit inside a SidebarProvider.
import { Fragment } from "react";
import {
  Bot,
  Clapperboard,
  Compass,
  Download,
  KeyRound,
  Library,
  Lightbulb,
  Rocket,
  ScrollText,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
import type { TipId } from "@arroxy/contract/features";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { DiscordMark, TelegramMark } from "@/components/brand-icons";
import { Mascot } from "@/components/mascot";
import { SidebarToggle } from "@/components/page";
import {
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { useOff } from "@/store";
import { useLibraryOn } from "@/view/libraryEntries";
import { cn } from "@/lib/utils";
import { lastShown } from "@/view/openText";
import { useTopOfSidebar } from "@/view/topRow";
import { ComingNav } from "@/screens/coming/ComingNav";
import { cameHere } from "@/view/coming";
import { Busy } from "@/screens/transcripts/make/TextsLine";
import type { At, Screen } from "@/view/nav";
import { tipControl } from "@/view/tipControl";

/** The tip of a screen's button, for those that have one. */
const tipOf: { readonly [S in Screen]?: typeof TipId.strict.Type } = {
  explore: "explore",
  agents: "agent",
};

/**
 * The sidebar's header and content: `screen` is the one shown; `needs`,
 * what needs the user, counts beside Downloads in the warning's colour.
 */
export function ScreensNav({
  screen,
  at,
  go,
  needs,
}: {
  screen: Screen;
  at: At;
  go: (to: Screen, at?: At) => void;
  needs: number;
}) {
  const top = useTopOfSidebar();
  const x = useText();
  const off = useOff();
  const library = useLibraryOn();
  const transcripts = off !== undefined && !off.has("transcripts");
  const nav = [
    { id: "queue", icon: Download, badge: needs, says: "nav.needYou", warn: true },
    ...(library
      ? ([{ id: "library", icon: Library, badge: 0, says: "", warn: false }] as const)
      : []),
    ...(transcripts
      ? ([{ id: "transcripts", icon: ScrollText, badge: 0, says: "", warn: false }] as const)
      : []),
    { id: "profiles", icon: SlidersHorizontal, badge: 0, says: "", warn: false },
    { id: "signIns", icon: KeyRound, badge: 0, says: "", warn: false },
    { id: "explore", icon: Compass, badge: 0, says: "", warn: false },
    { id: "agents", icon: Bot, badge: 0, says: "", warn: false },
  ] as const;
  // An entry's name with what its count counts, so a screen reader hears both.
  const named = (id: (typeof nav)[number]["id"], badge: number, says: string) =>
    badge
      ? x.t("nav.counted", { screen: x.t(`nav.${id}`), count: x.t(says, { count: badge }) })
      : x.t(`nav.${id}`);
  return (
    <>
      {/* Under window buttons at this side, the name gives way to the sidebar's button, and in the icon rail the mascot goes too. */}
      <SidebarHeader
        className={cn(
          "@container/brand flex-row items-center gap-2 overflow-hidden px-(--row-pad) py-2.5 [--row-pad:0.75rem]",
          top,
        )}
      >
        <Mascot pose="main" className="size-7 @max-[1rem]/brand:invisible" />
        <span className="text-sm font-semibold group-data-[collapsible=icon]:hidden @max-[7.5rem]/brand:hidden">
          {x.t("app.name")}
        </span>
        <div className="ms-auto -me-1 flex">
          <SidebarToggle head />
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {nav.map(({ id, icon: Icon, badge, says, warn }) => (
              <Fragment key={id}>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={screen === id}
                    {...tipControl(tipOf[id])}
                    className="data-active:text-sidebar-primary"
                    // Back to what Transcripts showed; pressed there, to its first page.
                    onClick={() =>
                      go(id, id === "transcripts" && screen !== id ? lastShown() : undefined)
                    }
                    tooltip={named(id, badge, says)}
                    aria-label={badge ? named(id, badge, says) : undefined}
                  >
                    <Icon aria-hidden />
                    <span>{x.t(`nav.${id}`)}</span>
                    {id === "transcripts" ? <Busy /> : null}
                  </SidebarMenuButton>
                  {badge ? (
                    <SidebarMenuBadge
                      className={cn(
                        warn
                          ? "bg-warning text-warning-foreground peer-hover/menu-button:text-warning-foreground peer-data-active/menu-button:text-warning-foreground"
                          : // The grey over the page's own ground: on glass the grey alone is see-through.
                            "bg-background bg-linear-to-r from-muted to-muted text-foreground peer-hover/menu-button:text-foreground peer-data-active/menu-button:text-foreground group-data-[collapsible=icon]:ring-1 group-data-[collapsible=icon]:ring-muted-foreground",
                        // On the rail it stands on the icon's upper corner: more digits run along the icon's top edge, and larger words grow up from it, never down over its middle.
                        "group-data-[collapsible=icon]:top-auto! group-data-[collapsible=icon]:-end-1 group-data-[collapsible=icon]:bottom-4.5 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:h-auto group-data-[collapsible=icon]:min-h-4 group-data-[collapsible=icon]:min-w-4 group-data-[collapsible=icon]:px-0.5 group-data-[collapsible=icon]:text-2xs group-data-[collapsible=icon]:leading-none",
                      )}
                      aria-hidden
                    >
                      {x.number(badge)}
                    </SidebarMenuBadge>
                  ) : null}
                </SidebarMenuItem>
                {id === "transcripts" && cameHere("studio", off) ? (
                  <StudioEntry
                    active={screen === "coming" && at.coming === "studio"}
                    onClick={() => go("coming", { coming: "studio" })}
                  />
                ) : null}
              </Fragment>
            ))}
          </SidebarMenu>
        </SidebarGroup>
        <ComingNav screen={screen} at={at} go={go} />
      </SidebarContent>
    </>
  );
}

/**
 * Studio's place under Transcripts, where a core makes texts for it to make
 * videos of: locked, with Coming soon's rocket, it leads to what it will do.
 */
function StudioEntry({ active, onClick }: { active: boolean; onClick: () => void }) {
  const x = useText();
  const name = x.t("coming.studio.name");
  const says = x.t("coming.here", { feature: name });
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className="text-sidebar-foreground/70 data-active:text-sidebar-primary"
        onClick={onClick}
        tooltip={says}
        aria-label={says}
      >
        <Clapperboard aria-hidden />
        <span>{name}</span>
        <Rocket aria-hidden className="ms-auto size-3 group-data-[collapsible=icon]:hidden" />
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** The entry of What Arroxy can do, in the sidebar's foot. */
export function CanDoEntry({ active, onClick }: { active: boolean; onClick: () => void }) {
  const x = useText();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className="data-active:text-sidebar-primary"
        onClick={onClick}
        tooltip={x.t("nav.canDo")}
      >
        <Lightbulb aria-hidden />
        <span>{x.t("nav.canDo")}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

const COMMUNITY = [
  { k: "discord", name: "Discord", icon: DiscordMark },
  { k: "telegram", name: "Telegram", icon: TelegramMark },
] as const;

/**
 * The community's links, side by side on one line of the sidebar's foot, or
 * one over the other where the line is too narrow for both names; collapsed
 * to icons, one icon each.  Links, so they open in the person's own browser
 * from the app and from a browser's page alike.
 */
export function CommunityLinks() {
  const x = useText();
  return (
    <SidebarMenuItem className="flex flex-wrap gap-0.5 group-data-[collapsible=icon]:flex-col">
      {COMMUNITY.map(({ k, name, icon: Icon }) => (
        <SidebarMenuButton
          key={k}
          size="sm"
          className="w-auto flex-auto gap-1.5 pe-1 text-muted-foreground group-data-[collapsible=icon]:flex-none"
          tooltip={x.t(`settings.aboutLink.${k}`)}
          aria-label={x.t(`settings.aboutLink.${k}`)}
          render={<a href={APP_LINKS[k]} target="_blank" rel="noopener noreferrer" />}
        >
          <Icon />
          <span>{name}</span>
        </SidebarMenuButton>
      ))}
    </SidebarMenuItem>
  );
}

/** Settings' entry, last in the sidebar's foot. */
export function SettingsEntry({ active, onClick }: { active: boolean; onClick: () => void }) {
  const x = useText();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className="data-active:text-sidebar-primary"
        onClick={onClick}
        tooltip={x.t("nav.settings")}
      >
        <Settings aria-hidden />
        <span>{x.t("nav.settings")}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

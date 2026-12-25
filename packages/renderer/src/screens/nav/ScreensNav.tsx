// The sidebar's top and its screens: the mascot and Arroxy's name, each
// screen with its count, then the Coming group; and Settings, which the
// sidebar's foot holds with What Arroxy can do.  The window draws them, and
// so do the demonstrations, which show the window as the user will see it.
// Both sit inside a SidebarProvider.
import {
  Bot,
  Compass,
  Download,
  KeyRound,
  Library,
  Lightbulb,
  ScrollText,
  Settings,
  SlidersHorizontal,
} from "lucide-react";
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
import { useTopOfSidebar } from "@/view/topRow";
import { ComingNav } from "@/screens/coming/ComingNav";
import type { At, Screen } from "@/view/nav";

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
              <SidebarMenuItem key={id}>
                <SidebarMenuButton
                  isActive={screen === id}
                  className="data-active:text-sidebar-primary"
                  onClick={() => go(id)}
                  tooltip={named(id, badge, says)}
                  aria-label={badge ? named(id, badge, says) : undefined}
                >
                  <Icon aria-hidden />
                  <span>{x.t(`nav.${id}`)}</span>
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
            ))}
          </SidebarMenu>
        </SidebarGroup>
        <ComingNav screen={screen} at={at} go={go} />
      </SidebarContent>
    </>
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

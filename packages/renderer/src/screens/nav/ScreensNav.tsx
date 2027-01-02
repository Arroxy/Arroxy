// The sidebar's top and its screens: the mascot and Arroxy's name, each
// screen with its count, in the person's order,
// the browser extension's entry, then the Coming group; and, for
// the sidebar's foot, What Arroxy can do, Feedback, the community's links and
// Settings.  The window draws them, and so do the demonstrations, which show the
// window as the user will see it.  Both sit inside a SidebarProvider.
//
// An entry the person hid draws nothing but while its page is open, whose name
// the lit entry alone says, or while it asks something.  `data-entry` tells a
// right click which entry it is on (EntryMenu.tsx).
import { Fragment } from "react";
import {
  Bot,
  Clapperboard,
  Compass,
  Download,
  KeyRound,
  Library,
  Lightbulb,
  type LucideIcon,
  MessageSquare,
  Puzzle,
  Rocket,
  ScrollText,
  Send,
  Settings,
  SlidersHorizontal,
  Users,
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
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useText } from "@/i18n";
import { useOff, useTelegramBot } from "@/store";
import { cn } from "@/lib/utils";
import { lastShown } from "@/view/openText";
import { useSettingsPage } from "@/view/settingsPage";
import { useTopOfSidebar } from "@/view/topRow";
import { ComingNav } from "@/screens/coming/ComingNav";
import { useExtensionToAdd } from "@/view/extension";
import { Busy, useTextsAsk } from "@/screens/transcripts/make/TextsLine";
import { type At, type Screen, useFeedbackPane } from "@/view/nav";
import { type ScreenEntry, screenOf, useSidebarEntries } from "@/view/sidebarEntries";
import { tipControl } from "@/view/tipControl";

/** The tip of a screen's button, for those that have one. */
const tipOf: { readonly [S in Screen]?: typeof TipId.strict.Type } = {
  explore: "explore",
  agents: "agent",
};
const icons: Readonly<Record<ScreenEntry, LucideIcon>> = {
  downloads: Download,
  library: Library,
  transcripts: ScrollText,
  profiles: SlidersHorizontal,
  sites: KeyRound,
  explore: Compass,
  agents: Bot,
  telegram: Send,
};
/** An entry's icon, for Settings' list of them too. */
export const entryIcons = {
  ...icons,
  coming: Rocket,
  can_do: Lightbulb,
  feedback: MessageSquare,
  community: Users,
} as const;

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
  const extension = useExtensionToAdd();
  const { screens, shows } = useSidebarEntries();
  const textsAsk = useTextsAsk() > 0;
  const nav = screens.map((entry) => {
    if (entry === "telegram") return { entry };
    const id = screenOf[entry];
    return {
      entry,
      id,
      icon: icons[entry],
      badge: id === "queue" ? needs : 0,
      shown: shows(entry, screen === id || (id === "transcripts" && textsAsk)),
    };
  });
  const onStudio = screen === "coming" && at.coming === "studio";
  const studio =
    off?.has("speech") === false && shows("transcripts", onStudio) && shows("coming", onStudio);
  const here = screen === "coming" && !(onStudio && studio);
  // An entry's name with what its count counts, so a screen reader hears both.
  const named = (id: (typeof screenOf)[Exclude<ScreenEntry, "telegram">], badge: number) =>
    badge
      ? x.t("nav.counted", {
          screen: x.t(`nav.${id}`),
          count: x.t("nav.needYou", { count: badge }),
        })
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
            {nav.map((n) => {
              if (n.entry === "telegram")
                return (
                  <TelegramEntry
                    key={n.entry}
                    screen={screen}
                    onClick={() => go("settings", { settings: "telegram" })}
                  />
                );
              const { entry, id, icon: Icon, badge, shown } = n;
              return (
                <Fragment key={id}>
                  {shown ? (
                    <SidebarMenuItem data-entry={entry}>
                      <SidebarMenuButton
                        isActive={screen === id}
                        {...tipControl(tipOf[id])}
                        className="data-active:text-sidebar-primary"
                        // Back to what Transcripts showed; pressed there, to its first page.
                        onClick={() =>
                          go(id, id === "transcripts" && screen !== id ? lastShown() : undefined)
                        }
                        tooltip={named(id, badge)}
                        aria-label={badge ? named(id, badge) : undefined}
                      >
                        <Icon aria-hidden />
                        <span>{x.t(`nav.${id}`)}</span>
                        {id === "transcripts" ? <Busy /> : null}
                      </SidebarMenuButton>
                      {badge ? (
                        <SidebarMenuBadge
                          className={cn(
                            "bg-warning text-warning-foreground peer-hover/menu-button:text-warning-foreground peer-data-active/menu-button:text-warning-foreground",
                            // On the rail it stands on the icon's upper corner: more digits run along the icon's top edge, and larger words grow up from it, never down over its middle.
                            "group-data-[collapsible=icon]:top-auto! group-data-[collapsible=icon]:-end-1 group-data-[collapsible=icon]:bottom-4.5 group-data-[collapsible=icon]:flex group-data-[collapsible=icon]:h-auto group-data-[collapsible=icon]:min-h-4 group-data-[collapsible=icon]:min-w-4 group-data-[collapsible=icon]:px-0.5 group-data-[collapsible=icon]:text-2xs group-data-[collapsible=icon]:leading-none",
                          )}
                          aria-hidden
                        >
                          {x.number(badge)}
                        </SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  ) : null}
                  {id === "transcripts" && studio ? (
                    <StudioEntry
                      active={onStudio}
                      onClick={() => go("coming", { coming: "studio" })}
                    />
                  ) : null}
                </Fragment>
              );
            })}
            {extension ? (
              <ExtensionEntry onClick={() => go("settings", { settings: "extension" })} />
            ) : null}
          </SidebarMenu>
        </SidebarGroup>
        {shows("coming", here) ? <ComingNav screen={screen} at={at} go={go} /> : null}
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

/**
 * The way to the browser extension, until it has been used: Settings' page of
 * it, where Settings' own entry is the one that says where the person is.  Last
 * among the screens, so that in a low window it is the one scrolled out of
 * sight, and the foot, which never scrolls, takes no more of their room.
 */
function ExtensionEntry({ onClick }: { onClick: () => void }) {
  const x = useText();
  const name = x.t("settings.section.extension");
  return (
    <SidebarMenuItem>
      <SidebarMenuButton {...tipControl("extension")} onClick={onClick} tooltip={name}>
        <Puzzle aria-hidden />
        <span>{name}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The person's Telegram bot, which has its page in Settings: lit while that
 * shows, with a dot while the bot doesn't work, amber where it needs them.
 * Hidden, it shows while it is lit or has the dot.
 */
function TelegramEntry({ screen, onClick }: { screen: Screen; onClick: () => void }) {
  const x = useText();
  const { shows } = useSidebarEntries();
  const active = useSettingsPage() === "telegram" && screen === "settings";
  const trouble = useTelegramBot()?.trouble;
  if (!shows("telegram", active || trouble !== undefined)) return null;
  const name = x.t("nav.telegram");
  const says = trouble === undefined ? name : x.t("nav.telegramStuck");
  return (
    <SidebarMenuItem data-entry="telegram">
      <SidebarMenuButton
        isActive={active}
        className="data-active:text-sidebar-primary"
        onClick={onClick}
        tooltip={says}
        aria-label={trouble === undefined ? undefined : says}
      >
        <Send aria-hidden />
        <span>{name}</span>
        {trouble === undefined ? null : (
          <i
            aria-hidden
            className={cn(
              "ms-auto size-2 shrink-0 rounded-full group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:end-1 group-data-[collapsible=icon]:top-1",
              trouble === "unreachable" ? "bg-muted-foreground" : "bg-warning",
            )}
          />
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** What Arroxy can do, over the line that sets off the rest of the sidebar's foot; hidden, its line goes with it. */
export function CanDoEntry({ active, onClick }: { active: boolean; onClick: () => void }) {
  const x = useText();
  const { shows } = useSidebarEntries();
  if (!shows("can_do", active)) return null;
  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem data-entry="can_do">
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
      </SidebarMenu>
      <SidebarSeparator />
    </>
  );
}

/** Feedback's entry, where this core takes any. */
export function FeedbackEntry() {
  const x = useText();
  const { offered, open, show } = useFeedbackPane();
  const { shows } = useSidebarEntries();
  if (!offered || !shows("feedback", open)) return null;
  return (
    <SidebarMenuItem data-entry="feedback">
      <SidebarMenuButton
        isActive={open}
        className="data-active:text-sidebar-primary"
        onClick={() => show()}
        tooltip={x.t("nav.feedback")}
      >
        <MessageSquare aria-hidden />
        <span>{x.t("nav.feedback")}</span>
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
  const { shows } = useSidebarEntries();
  if (!shows("community", false)) return null;
  return (
    <SidebarMenuItem
      data-entry="community"
      className="flex flex-wrap gap-0.5 group-data-[collapsible=icon]:flex-col"
    >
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
  // That page has an entry of its own.
  const telegram = useSettingsPage() === "telegram";
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active && !telegram}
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

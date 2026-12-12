// Explore's frame: the toolbar around the page the shell's own view shows,
// where a user browses sites and signs in to them, on one line.
// Download adds the page with the profile its link gets (its site's, else
// the one for new downloads), its icon the profile's; the split button's
// chevron opens the profile picker, whose pick is for the next download
// only, as the add bar's is, with its one-time changes beside the
// profiles: both go once it is added or the page changes; Choose…, the wand beside it, asks
// everything first.
// What goes in the address bar is a link, else words for the search engine.
// Home opens a menu of pages to start from: the search engine's home, the
// sites you download from most and the core's popular sites.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  Download,
  Globe,
  House,
  Info,
  KeyRound,
  ListPlus,
  ListVideo,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  TriangleAlert,
  Shield,
  ShieldOff,
  Wand2,
  X,
  ZoomIn,
} from "lucide-react";
import { ButtonGroup } from "@/components/ui/button-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Hinted } from "@/components/hint";
import { usePlan } from "@/view/plan";
import { ExploreSaid } from "./said";
import type { PlanPayload } from "@/store";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarToggle } from "@/components/page";
import type { HomeSite } from "@arroxy/client/names";
import { useCountsOnce, usePopular, useStore } from "@/store";
import { useText } from "@/i18n";
import { addressOf, engineOf, finishedDownloads, homeMenuOf, homeOf } from "@/view/explore";
import {
  type Action,
  type Explore,
  type ExplorePlace,
  type ExploreProblem,
  type ExploreState,
  useExploreState,
} from "@/store";
import { useGo } from "@/view/nav";
import { activeProfileOf, profileName } from "@/view/profile";
import type { Draft } from "@/screens/choices/ChoiceEditor";
import { ProfileSwitcher, profileIcon } from "@/screens/profiles/ProfileSwitcher";
import { OneTimeChanges } from "@/screens/queue/QuickSettings";
import { coversValues } from "@/screens/queue/SiteProfile";

const pageZooms = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200];

/** An icon-only toolbar button whose hint names what it does. */
function IconButton({
  hint,
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  hint: string;
  label?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Hinted
      hint={hint}
      render={
        <Button
          size="icon-sm"
          variant={pressed ? "secondary" : "ghost"}
          aria-pressed={pressed}
          aria-label={label ?? hint}
          disabled={disabled}
          onClick={onClick}
        />
      }
    >
      {children}
    </Hinted>
  );
}

/** The page's zoom: a magnifier that opens smaller, the percentage, larger and reset. */
function PageZoom({ zoom, set }: { zoom: number; set: (z: number) => void }) {
  const x = useText();
  const i = pageZooms.indexOf(zoom);
  const step = (d: -1 | 1) => {
    const at = i < 0 ? pageZooms.findIndex((z) => z > zoom) - (d < 0 ? 1 : 0) : i + d;
    const z = pageZooms[Math.min(pageZooms.length - 1, Math.max(0, at))];
    if (z !== undefined) set(z);
  };
  const label = x.t("explore.pageZoom", { zoom: x.percent(zoom / 100) });
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  size="icon-sm"
                  variant={zoom === 100 ? "ghost" : "secondary"}
                  aria-label={label}
                />
              }
            />
          }
        >
          <ZoomIn aria-hidden />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="flex w-auto flex-row items-center gap-1 p-1.5">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={x.t("explore.zoomOut")}
          disabled={zoom <= pageZooms[0]!}
          onClick={() => step(-1)}
        >
          <Minus aria-hidden />
        </Button>
        <span className="w-12 text-center text-sm tabular-nums" aria-live="polite">
          {x.percent(zoom / 100)}
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={x.t("explore.zoomIn")}
          disabled={zoom >= pageZooms[pageZooms.length - 1]!}
          onClick={() => step(1)}
        >
          <Plus aria-hidden />
        </Button>
        <Button size="sm" variant="outline" disabled={zoom === 100} onClick={() => set(100)}>
          {x.t("explore.zoomReset")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

// Whether the spare-account notice was dismissed: a convenience of this window.
const spareKey = "arroxy.explore.spareSeen";
const spareSeen = () => {
  try {
    return localStorage.getItem(spareKey) === "1";
  } catch {
    return false;
  }
};

// What the window draws over its screens: every popup (each Base UI portal's
// own element) and the toasts. A native page is drawn above them all.
const overlays = "[data-base-ui-portal] > *, [data-sonner-toast]";
const meets = (a: DOMRect, b: DOMRect) =>
  a.width > 0 && a.height > 0 && a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;

/**
 * Lays Explore's page over `area` while the screen is shown, following its
 * size, and hides it when the screen goes. While anything the window draws
 * is over the area, the page hides with its sound playing on, and the area
 * shows the picture this answers in its place, so nothing blinks.
 */
function usePage(
  area: React.RefObject<HTMLDivElement | null>,
  explore: Explore | undefined,
  home: string,
): string | undefined {
  const [shot, setShot] = useState<string>();
  const homeNow = useRef(home);
  homeNow.current = home;
  useLayoutEffect(() => {
    const el = area.current;
    if (explore === undefined || el === null) return;
    let frame = 0;
    let gone = false;
    let covered = false;
    // Each cover counts up, so a picture that comes after the cover ended is dropped.
    let covers = 0;
    let sent = "";
    const send = (p: ExplorePlace) => {
      const k = JSON.stringify(p);
      const done = k === sent ? Promise.resolve() : explore.place(p);
      sent = k;
      return done;
    };
    const cover = async () => {
      const n = ++covers;
      const picture = await explore.shot();
      if (gone || n !== covers) return;
      setShot(picture);
      // The page goes once its picture is painted in its place.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!gone && n === covers) void send({ _tag: "cover" });
        }),
      );
    };
    // Measured a frame after a change, once popups have found their place.
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = el.getBoundingClientRect();
        const over = [...document.querySelectorAll(overlays)].some((o) =>
          meets(o.getBoundingClientRect(), box),
        );
        if (over) {
          if (!covered) void cover();
          covered = true;
          return;
        }
        covered = false;
        const n = ++covers;
        const { x, y, width, height } = box;
        // The picture stays until the page is back over it.
        void send({ _tag: "show", bounds: { x, y, width, height }, home: homeNow.current }).then(
          () => !gone && n === covers && setShot(undefined),
        );
      });
    };
    update();
    const sized = new ResizeObserver(update);
    sized.observe(el);
    const drawn = new MutationObserver(update);
    drawn.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      sized.disconnect();
      drawn.disconnect();
      window.removeEventListener("resize", update);
      void explore.place({ _tag: "leave" });
    };
  }, [area, explore]);
  return shot;
}

// What a problem's banner looks like: a failure red, one that needs the
// user amber, one Arroxy fixes by itself plain.
const looks = {
  failed: { icon: CircleAlert, tone: "bg-destructive/10", mark: "text-destructive" },
  needsYou: { icon: TriangleAlert, tone: "", mark: "text-warning" },
  info: { icon: Info, tone: "bg-muted", mark: "text-muted-foreground" },
} as const;

/** Why Explore shows no page, or not the page asked for, with its fix. */
function Problem({ problem, reload }: { problem: ExploreProblem; reload: () => void }) {
  const x = useText();
  const go = useGo();
  const fix = "fix" in problem ? problem.fix : undefined;
  const look =
    problem.code === "ad_lists_failed"
      ? looks.info
      : fix === "proxy_settings"
        ? looks.needsYou
        : looks.failed;
  const Icon = look.icon;
  return (
    <div
      role={look === looks.info ? "status" : "alert"}
      className={`flex items-center gap-2 border-b px-3 py-2 text-sm ${look.tone}`}
    >
      <Icon className={`size-4 shrink-0 ${look.mark}`} aria-hidden />
      <span className="min-w-0 flex-1">{x.t(`explore.problem.${problem.code}`)}</span>
      {fix === "proxy_settings" ? (
        <Button
          size="xs"
          variant="outline"
          className="shrink-0"
          onClick={() => go("settings", { settings: "route" })}
        >
          {x.t("explore.openSettings")}
        </Button>
      ) : fix === "reload" ? (
        <Button size="xs" variant="outline" className="shrink-0" onClick={reload}>
          {x.t("explore.reload")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Home: a menu of pages to start from, each opened here by `go`. The
 * popular sites are read once with the screen, the counts each time it
 * opens.
 */
function HomeMenu({ engine, go }: { engine: string; go: (url: string) => void }) {
  const x = useText();
  const label = x.t("explore.home");
  const popular = usePopular();
  return (
    <DropdownMenu>
      <Hinted
        hint={label}
        render={
          <DropdownMenuTrigger
            render={<Button size="icon-sm" variant="ghost" aria-label={label} />}
          />
        }
      >
        <House aria-hidden />
      </Hinted>
      <DropdownMenuContent className="w-auto min-w-60">
        <HomeRows engine={engine} popular={popular ?? []} go={go} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The menu's rows, mounted each time it opens: the search engine's home,
// then the sites you finished most downloads from, then the popular ones
// but those. Until the counts are in, only the start page shows, so no
// row moves under the pointer when they come.
function HomeRows({
  engine,
  popular,
  go,
}: {
  engine: string;
  popular: ReadonlyArray<HomeSite>;
  go: (url: string) => void;
}) {
  const x = useText();
  const counts = useCountsOnce(finishedDownloads, "site");
  const menu =
    counts === undefined
      ? { yours: [], popular: [] }
      : homeMenuOf(counts ?? {}, popular, (key) => ({
          name: x.name.site(key),
          home: x.name.home(key),
        }));
  return (
    <>
      <DropdownMenuItem onClick={() => go(homeOf(engine))}>
        {x.t("explore.startPage")}
        <span className="ms-auto ps-4 text-xs text-muted-foreground">
          {x.t(`settings.engine.${engineOf(engine)}`)}
        </span>
      </DropdownMenuItem>
      {menu.yours.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{x.t("explore.yourSites")}</DropdownMenuLabel>
            {menu.yours.map((s) => (
              <DropdownMenuItem key={s.site} onClick={() => go(s.home)}>
                {s.name}
                <span className="ms-auto ps-4 text-xs text-muted-foreground tabular-nums">
                  <span aria-hidden>{x.number(s.count)}</span>
                  <span className="sr-only">
                    {x.t("explore.siteDownloads", { count: s.count })}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </>
      ) : null}
      {menu.popular.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{x.t("explore.popular")}</DropdownMenuLabel>
            {menu.popular.map((s) => (
              <DropdownMenuItem key={s.site} onClick={() => go(s.home)}>
                {s.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </>
      ) : null}
    </>
  );
}

// Read in a browser, where the screen shows no page and no state.
const noExplore: Explore = {
  get: () => blankState,
  subscribe: () => () => {},
  do: async () => {},
  place: async () => {},
  shot: async () => undefined,
  cookies: async () => [],
};
const blankState: ExploreState = {
  url: "",
  canBack: false,
  canForward: false,
  loading: false,
  adBlock: false,
  pageZoom: 100,
};

export function ExploreScreen() {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const [spare, setSpare] = useState(!spareSeen());
  const explore = s.explore;
  const area = useRef<HTMLDivElement>(null);
  // The first time, Explore opens on the search engine's home.
  const shot = usePage(area, explore, homeOf(s.prefs.searchEngine));
  const e = useExploreState(explore ?? noExplore);
  // Pressed once, a Download adds once; the buttons rest while it does.
  const [adding, setAdding] = useState(false);
  const busy = useRef(false);
  // The next download's one-time changes, made in the profile picker: they go once it is added,
  // or the page changes.
  const [once, setOnce] = useState<Draft>({});
  const [picked, setPicked] = useState<string>();
  useEffect(() => {
    setOnce({});
    setPicked(undefined);
  }, [e.url]);
  // What the page's link names and the adds it offers, with the one-time changes, as the core
  // reads it without asking the site.
  const planned = usePlan(
    {
      of: {
        _tag: "add",
        inputs: [{ _tag: "link", url: e.url }],
        ...(Object.keys(once).length ? { choices: once } : {}),
        ...(picked === undefined ? {} : { profile: picked }),
      },
      // Planned again when the device's profile or a site's changes, which the core reads.
    } as unknown as PlanPayload,
    JSON.stringify([
      s.prefs.activeProfile ?? null,
      s.sites.map((q) => [q.ref.site, q.spec.profile ?? null]),
    ]),
    true,
  )?.planned[0];
  const page = planned?.input;
  if (!explore)
    return (
      <div className="grid flex-1 place-items-center p-6 text-sm text-muted-foreground">
        {x.t("explore.desktopOnly")}
      </div>
    );
  const profile = activeProfileOf(s.profiles, planned?.profile?.key ?? s.prefs.activeProfile);
  const site = e.signingIn ? x.name.site(e.signingIn) : "";
  const offered = (code: string) => page?.actions.find((a) => a.code === code);
  const [item, list, plain, ask, paused] = [
    "download_item",
    "download_list",
    "download",
    "download_ask",
    "download_paused",
  ].map(offered);
  const add = async (a: Action | undefined) => {
    if (a === undefined || busy.current) return;
    busy.current = true;
    setAdding(true);
    try {
      // A sign-in just made on the page reaches the core first; the add
      // goes even when the cookies didn't.
      await explore.do({ _tag: "push" }).catch(() => {});
      await s.send(a);
      setOnce({});
      setPicked(undefined);
    } finally {
      busy.current = false;
      setAdding(false);
    }
  };
  const profileLabel = profile ? profileName(x.t, profile) : "";
  const hint = x.t("explore.downloadHint", { profile: profileLabel });
  const menuName = x.t("switcher.label", { profile: profileLabel });
  const ProfileIcon = profile ? profileIcon(profile) : Download;
  // The download carries one-time changes: a dot on its button says so.
  const changed = Object.keys(once).length ? (
    <span
      role="img"
      aria-label={x.t("explore.withChanges")}
      className="size-1.5 shrink-0 rounded-full bg-primary-foreground"
    />
  ) : null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <h1 className="sr-only">{x.t("nav.explore")}</h1>
      <div className="@container/bar flex items-center gap-1 border-b px-2 py-1.5" role="toolbar">
        <SidebarToggle />
        <HomeMenu
          engine={s.prefs.searchEngine}
          go={(url) => void explore.do({ _tag: "go", url })}
        />
        <IconButton
          hint={x.t("explore.back")}
          disabled={!e.canBack}
          onClick={() => explore.do({ _tag: "back" })}
        >
          <ArrowLeft className="rtl:-scale-x-100" aria-hidden />
        </IconButton>
        <IconButton
          hint={x.t("explore.forward")}
          disabled={!e.canForward}
          onClick={() => explore.do({ _tag: "forward" })}
        >
          <ArrowRight className="rtl:-scale-x-100" aria-hidden />
        </IconButton>
        <IconButton hint={x.t("explore.reload")} onClick={() => explore.do({ _tag: "reload" })}>
          <RefreshCw className={e.loading ? "animate-spin" : ""} aria-hidden />
        </IconButton>
        <form
          className="relative mx-1 min-w-40 flex-1"
          // An address reads left to right in every language, its lock beside its start.
          dir="ltr"
          onSubmit={(ev) => {
            ev.preventDefault();
            const text = new FormData(ev.currentTarget).get("address");
            explore.do({
              _tag: "go",
              url: addressOf(
                String(text ?? ""),
                s.prefs.searchEngine,
                s.signIns.flatMap((r) => r.hosts),
              ),
            });
          }}
        >
          {e.url.startsWith("https://") ? (
            <Lock
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
          ) : null}
          <Input
            key={e.url}
            name="address"
            defaultValue={e.url}
            className="h-8 ps-8 font-mono text-xs"
            aria-label={x.t("explore.address")}
          />
        </form>
        <IconButton
          hint={x.t(e.adBlock ? "explore.adBlockOn" : "explore.adBlockOff")}
          label={x.t("explore.adBlock")}
          pressed={e.adBlock}
          onClick={() => explore.do({ _tag: "adBlock", on: !e.adBlock })}
        >
          {e.adBlock ? <Shield aria-hidden /> : <ShieldOff aria-hidden />}
        </IconButton>
        <PageZoom zoom={e.pageZoom} set={(z) => explore.do({ _tag: "pageZoom", pageZoom: z })} />
        <ExploreSaid />
        {/* On a narrow toolbar the two adds show only their icons (their words stay for readers), so it stays one line. */}
        <ButtonGroup className="ms-1 shrink-0">
          {item && list ? (
            <>
              <Hinted
                hint={hint}
                render={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={adding}
                    onClick={() => void add(item)}
                  />
                }
              >
                <Download aria-hidden />
                <span className="@max-[38rem]/bar:sr-only">{x.action(item)}</span>
              </Hinted>
              <Hinted
                hint={x.t("explore.listHint", {
                  action: x.action(list),
                  profile: profile ? profileName(x.t, profile) : "",
                })}
                render={<Button size="sm" disabled={adding} onClick={() => void add(list)} />}
              >
                <ListVideo aria-hidden />
                <span className="@max-[38rem]/bar:sr-only">{x.action(list)}</span>
                {changed}
              </Hinted>
            </>
          ) : (
            <Hinted
              hint={page && !plain ? x.t("explore.notTaken") : hint}
              render={
                <Button size="sm" disabled={adding || !plain} onClick={() => void add(plain)} />
              }
            >
              <ProfileIcon className="@max-[38rem]/bar:hidden" aria-hidden />
              {x.t("explore.download")}
              {changed}
            </Hinted>
          )}
          <ProfileSwitcher
            own={{
              value: profile?.ref.key ?? "",
              onPick: setPicked,
              downloads: 1,
              title: x.t("add.site.title", coversValues(1)),
              scope: x.t("add.site.scopeNoSite", coversValues(1)),
            }}
            trigger={
              <Button
                size="icon-sm"
                aria-label={menuName}
                title={menuName}
                // Over the group's own border-s-0 for a button after another.
                className="border-s! border-primary-foreground/20"
              />
            }
            once={() => (
              <OneTimeChanges
                values={once}
                onChange={setOnce}
                resolved={planned?.choices}
                saves={planned?.actions ?? []}
                downloads={list && !item ? "list" : 1}
                profile={profile?.ref.key}
              />
            )}
            foot={
              <Button
                size="sm"
                variant="ghost"
                disabled={adding || !paused}
                onClick={() => void add(paused)}
              >
                <ListPlus aria-hidden />
                {x.t("add.paused")}
              </Button>
            }
          />
        </ButtonGroup>
        {/* Choose… beside Download, not in its menu. */}
        <Hinted
          hint={x.t("explore.chooseHint")}
          render={
            <Button
              size="icon-sm"
              variant="outline"
              className="shrink-0 rounded-full"
              aria-label={x.t("add.choose")}
              disabled={adding || !ask}
              onClick={() => void add(ask)}
            />
          }
        >
          <Wand2 aria-hidden />
        </Hinted>
      </div>
      {e.problem ? (
        <Problem problem={e.problem} reload={() => void explore.do({ _tag: "reload" })} />
      ) : null}
      {e.signingIn ? (
        <div className="flex items-center gap-2 border-b bg-primary/10 px-3 py-2 text-sm">
          <KeyRound className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">{x.t("explore.signingIn", { site })}</span>
          <Button size="xs" variant="outline" className="shrink-0" onClick={() => go("signIns")}>
            {x.t("explore.backToSignIns")}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={x.t("common.dismiss")}
            onClick={() => explore.do({ _tag: "endSignIn" })}
          >
            <X aria-hidden />
          </Button>
        </div>
      ) : spare ? (
        <div className="flex items-center gap-2 border-b px-3 py-2 text-sm">
          <KeyRound className="size-4 shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1">{x.t("explore.spare")}</span>
          <Button
            size="xs"
            variant="ghost"
            className="shrink-0"
            onClick={() => {
              setSpare(false);
              try {
                localStorage.setItem(spareKey, "1");
              } catch {
                /* shown again next time */
              }
            }}
          >
            {x.t("explore.gotIt")}
          </Button>
        </div>
      ) : null}
      {/* The shell lays Explore's page over this area; covered, its picture shows here. */}
      <div
        ref={area}
        className="relative grid flex-1 place-items-center bg-muted/40 text-sm text-muted-foreground"
      >
        {shot ? (
          <img src={shot} alt="" className="absolute inset-0 size-full" draggable={false} />
        ) : (
          <div className="flex flex-col items-center gap-2">
            <Globe className="size-8" aria-hidden />
            {x.t("explore.pageHere")}
          </div>
        )}
      </div>
    </div>
  );
}

// Explore's frame: the toolbar around the page the shell's own view shows,
// where a user browses sites and signs in to them, on one line.
// Download adds the page with the profile its link gets (its site's, else
// the one for new downloads), its icon the profile's; the split button's
// chevron opens the profile picker, whose pick is for the next download
// only, as the add bar's is, and beside it stands Just this once: both go
// once it is added or the page changes; Choose…, the wand beside it, asks
// everything first.
// What goes in the address bar is a link, else words for the search engine.
// Home opens a menu of pages to start from: Following, the search engine's home, the
// sites you download from most and the core's popular sites.
// Where the core has an Arroxy view of the page, a switch beside the address
// chooses it or the site's own page, the Original; the native page lies over
// the area only while the Original shows.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Globe,
  House,
  KeyRound,
  ListPlus,
  ListVideo,
  Lock,
  Minus,
  Newspaper,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldEllipsis,
  ShieldOff,
  Wand2,
  X,
  ZoomIn,
} from "lucide-react";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  OverPage,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useNativeHint,
} from "@/components/ui/tooltip";
import { Hinted } from "@/components/hint";
import { usePlanWait } from "@/view/plan";
import { ToastPlace } from "@/view/said";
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
import { zoomEnds, zoomStep } from "@arroxy/client/explore";
import { useCountsOnce, useNamedTasks, useOff, usePopular, useStore } from "@/store";
import { cn } from "@/lib/utils";
import { useTallRow, useTopRow } from "@/view/topRow";
import { useText } from "@/i18n";
import { repeatedClick } from "@/live/onePress";
import { addressOf, engineOf, finishedDownloads, homeMenuOf, homeOf } from "@/view/explore";
import {
  type Action,
  type Explore,
  type ExplorePlace,
  type ExploreProblem,
  type ExploreState,
  useExploreState,
} from "@/store";
import { useAct } from "@/view/action";
import { useGo } from "@/view/nav";
import { linesNow } from "@/view/links";
import { activeProfileOf, profileName } from "@/view/profile";
import { type Draft } from "@/view/choices";
import { ProfileSwitcher, profileIcon } from "@/screens/profiles/ProfileSwitcher";
import { JustThisOnce } from "@/screens/queue/QuickSettings";
import { coversValues } from "@/screens/queue/SiteProfile";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type ViewChoice, canBack, canForward, keepView, placeOf, storedView } from "@/view/arroxy";
import { AppMark } from "@/components/app-mark";
import { ArroxyView } from "./ArroxyView";
import { arroxyView, useArroxyView } from "./viewHistory";
import { usePageKind } from "./reads";
import { skipsOf, unsavedBy, unsavedToast } from "@/view/refused";
import { type WatchDownload, useWatchDownload } from "./watchDownload";
import { againFills, inDownloadsOf } from "@/view/again";
import { VerdictNote } from "@/screens/queue/PasteRow";
import { Bar, looks } from "./ProblemBar";
import { type OpenDownload, PageAndDownloads, PanelButton } from "./DownloadsPanel";
import { addBeside, ShowDownload } from "@/view/downloadsPanel";

// What the banner says over a page an action opened, by what it is for.
const signInLines = {
  sign_in: "explore.signingIn",
  confirm_at_site: "explore.confirming",
  get_access: "explore.gettingAccess",
} as const;

// The shield says what happens to ads, never only what was asked for.
const shields = {
  off: { icon: ShieldOff, hint: "explore.adBlockOff" },
  starting: { icon: ShieldEllipsis, hint: "explore.adBlockStarts" },
  on: { icon: Shield, hint: "explore.adBlockOn" },
  failed: { icon: ShieldAlert, hint: "explore.adBlockFails" },
} as const;

/** An icon-only toolbar button whose hint names what it does. */
function IconButton({
  hint,
  label,
  pressed,
  disabled,
  keepsFocus,
  onClick,
  children,
}: {
  hint: string;
  label?: string;
  pressed?: boolean;
  disabled?: boolean;
  /** One its own press can disable keeps the focus then. */
  keepsFocus?: boolean;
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
          focusableWhenDisabled={keepsFocus}
          // Kept focusable, it is only marked as off, so it is drawn so.
          className="aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
          onClick={onClick}
        />
      }
    >
      {children}
    </Hinted>
  );
}

/**
 * The page's zoom: a magnifier that opens Smaller, the percentage, Larger and
 * Reset beside it, in the toolbar itself, since a popup would cover the very
 * page the zoom changes. They stay until the magnifier is pressed again, or
 * Escape. A percentage typed counts on Enter or once its field is left; what
 * is no number, or Escape, puts the page's own back.
 */
function PageZoom({
  zoom,
  set,
  open,
  setOpen,
}: {
  zoom: number;
  set: (z: number) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const x = useText();
  const [typed, setTyped] = useState<string>();
  const magnifier = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // While nothing is typed, the field's number is picked whole, for the next to replace it.
  useEffect(() => {
    if (typed === undefined && document.activeElement === field.current) field.current?.select();
  }, [typed, zoom]);
  const label = x.t("explore.pageZoom", { zoom: x.percent(zoom / 100) });
  const take = () => {
    // Its first number: "112.5" is 112, and Turkish writes "%112".
    const percent = Number.parseInt(/\d+/.exec(typed ?? "")?.[0] ?? "", 10);
    setTyped(undefined);
    if (!Number.isNaN(percent) && percent !== zoom) set(percent);
  };
  return (
    <div
      className="flex shrink-0 items-center gap-1"
      onKeyDown={(ev) => {
        if (ev.key !== "Escape" || !open) return;
        // Its own step back: the next Escape is the window's.
        ev.preventDefault();
        ev.stopPropagation();
        if (typed !== undefined) return setTyped(undefined);
        setOpen(false);
        magnifier.current?.focus();
      }}
    >
      <Hinted
        hint={label}
        render={
          <Button
            ref={magnifier}
            size="icon-sm"
            variant={open || zoom !== 100 ? "secondary" : "ghost"}
            aria-expanded={open}
            aria-label={label}
            onClick={() => setOpen(!open)}
          />
        }
      >
        <ZoomIn aria-hidden />
      </Hinted>
      {open ? (
        <div role="group" aria-label={label} className="flex items-center">
          <IconButton
            hint={x.t("explore.zoomOut")}
            keepsFocus
            disabled={zoom <= zoomEnds.least}
            onClick={() => set(zoomStep(zoom, -1))}
          >
            <Minus aria-hidden />
          </IconButton>
          <Input
            ref={field}
            className="h-7 w-[calc(3.25rem*var(--words))] px-1 text-center text-xs tabular-nums md:text-xs"
            inputMode="numeric"
            aria-label={x.t("explore.zoomPercent")}
            value={typed ?? x.percent(zoom / 100)}
            onMouseDown={(ev) => {
              if (typed !== undefined) return;
              ev.preventDefault();
              ev.currentTarget.focus();
              ev.currentTarget.select();
            }}
            onFocus={(ev) => ev.currentTarget.select()}
            onChange={(ev) => setTyped(ev.target.value)}
            onBlur={take}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" && !ev.nativeEvent.isComposing) take();
            }}
          />
          <span className="sr-only" aria-live="polite">
            {x.percent(zoom / 100)}
          </span>
          <IconButton
            hint={x.t("explore.zoomIn")}
            keepsFocus
            disabled={zoom >= zoomEnds.most}
            onClick={() => set(zoomStep(zoom, 1))}
          >
            <Plus aria-hidden />
          </IconButton>
          <IconButton
            hint={x.t("explore.zoomReset")}
            keepsFocus
            disabled={zoom === 100}
            onClick={() => set(100)}
          >
            <RotateCcw aria-hidden />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}

// What this window remembers of the lines Explore says once: "1" at `spareKey`
// once the spare-account one was dismissed; at `linkMenuKey` "1" after the first
// Download pressed over the site's own page, "2" from the second, when the line on
// the links' own menu shows, which does the same without opening each page, and
// "3" once that was dismissed.
const spareKey = "arroxy.explore.spareSeen";
const linkMenuKey = "arroxy.explore.linkMenu";
const remembered = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const remember = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Said again next time.
  }
};

// What the window draws over its screens: every popup (each Base UI portal's
// own element). A native page is drawn above them all; the window's toasts
// show over it in the shell's layer meanwhile (ToastPlace).
const overlays = "[data-base-ui-portal] > *";
// Where those portals are: straight in the page's body, or inside the one of the popup that
// opened them. A player in full screen holds its own, over no native page.
const portals = ":scope > [data-base-ui-portal]";
// How long what covers the page waits for its picture, in ms: longer than most
// captures take, shorter than a person takes for a press that did nothing.
const PICTURE_WAIT = 300;
const meets = (a: DOMRect, b: DOMRect) =>
  a.width > 0 && a.height > 0 && a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;

/**
 * Lays Explore's page over `area` while the screen is shown, following its
 * size and its side, and hides it when the screen goes. While anything the window draws
 * is over the area, the page hides with its sound playing on, and the area
 * shows the picture this answers in its place, so nothing blinks; a picture
 * that is late, fails or can't be taken never keeps the page over what was
 * opened. So it does while `area` says it is covered (`data-covered`), as by Downloads in a narrow
 * window. While `area` says Downloads stands over the site (`data-over`), the page is laid out as
 * wide as the room they share. Not `active`, as while the Arroxy view shows, the page is placed nowhere.
 * It tells `ToastPlace` whether the page shows.
 */
function usePage(
  area: React.RefObject<HTMLDivElement | null>,
  explore: Explore | undefined,
  home: string,
  active: boolean,
): string | undefined {
  const [shot, setShot] = useState<string>();
  const shows = useContext(ToastPlace);
  const homeNow = useRef(home);
  homeNow.current = home;
  useLayoutEffect(() => {
    const el = area.current;
    if (explore === undefined || el === null || !active) return;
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
      const over = () => gone || n !== covers;
      const hide = () => {
        if (over()) return;
        shows(false);
        void send({ _tag: "cover" });
      };
      const late = setTimeout(() => {
        // Never the picture an earlier cover left, perhaps of another page.
        if (!over()) setShot(undefined);
        hide();
      }, PICTURE_WAIT);
      const picture = await explore.shot().catch(() => undefined);
      clearTimeout(late);
      if (over()) return;
      setShot(picture);
      // The page goes once its picture is painted in its place.
      if (picture === undefined) hide();
      else requestAnimationFrame(() => requestAnimationFrame(hide));
    };
    // The popups watched for a move or a change of size of their own: one is
    // drawn before it has its place, and Home's menu grows as its counts come.
    const watched = new WeakSet<Element>();
    // Measured a frame after a change.
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = el.getBoundingClientRect();
        for (const p of document.body.querySelectorAll(portals))
          drawn.observe(p, { childList: true, subtree: true });
        const popups = [...document.querySelectorAll(overlays)];
        for (const o of popups)
          if (!watched.has(o)) {
            watched.add(o);
            sized.observe(o);
            drawn.observe(o, { attributeFilter: ["style"] });
          }
        const over =
          el.dataset["covered"] !== undefined ||
          popups.some((o) => meets(o.getBoundingClientRect(), box));
        if (over) {
          if (!covered) void cover();
          covered = true;
          return;
        }
        covered = false;
        const n = ++covers;
        const { x, y, width, height } = box;
        // The picture stays until the page is back over it.
        const room =
          el.dataset["over"] === undefined ? null : el.closest<HTMLElement>("[data-page-room]");
        const whole = room === null ? {} : { whole: room.getBoundingClientRect().width };
        const bounds = { x, y, width, height };
        void send({ _tag: "show", bounds, home: homeNow.current, ...whole }).then(() => {
          if (gone || n !== covers) return;
          setShot(undefined);
          shows(true);
        });
      });
    };
    const sized = new ResizeObserver(update);
    sized.observe(el);
    const drawn = new MutationObserver(update);
    update();
    // Only popups coming and going: the window's own lists change many times a second, and what
    // moves the area changes its size.
    drawn.observe(document.body, { childList: true });
    drawn.observe(el, { attributeFilter: ["data-covered", "data-over"] });
    // A language written the other way mirrors the window: the area moves and
    // keeps its size.
    drawn.observe(document.documentElement, { attributeFilter: ["dir"] });
    window.addEventListener("resize", update);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      sized.disconnect();
      drawn.disconnect();
      window.removeEventListener("resize", update);
      shows(false);
      void explore.place({ _tag: "leave" });
    };
  }, [area, explore, active, shows]);
  return active ? shot : undefined;
}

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
  return (
    <Bar
      look={look}
      actions={
        fix === "proxy_settings" ? (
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
        ) : null
      }
    >
      {x.t(`explore.problem.${problem.code}`)}
    </Bar>
  );
}

/**
 * Home: a menu of pages to start from, each opened here by `go`. The
 * popular sites are read once with the screen, the counts each time it
 * opens.
 */
function HomeMenu({
  engine,
  go,
  following,
}: {
  engine: string;
  go: (url: string) => void;
  /** Shows Following in the Arroxy view; absent while the core turns the view off. */
  following: (() => void) | undefined;
}) {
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
        {following === undefined ? null : (
          <>
            <DropdownMenuItem onClick={following}>
              <Newspaper aria-hidden />
              {x.t("explore.view.following")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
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
      : homeMenuOf(
          Object.fromEntries((counts ?? []).map((g) => [g.key["site"], g.count])),
          popular,
          (key) => ({
            name: x.name.site(key),
            home: x.name.home(key),
          }),
        );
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
  toasts: async () => {},
  onToast: () => () => {},
  onAdd: () => () => {},
};
const blankState: ExploreState = {
  url: "",
  canBack: false,
  canForward: false,
  loading: false,
  adBlock: "off",
  pageZoom: 100,
};

/**
 * The switch between the Arroxy view and the Original, beside the address.
 * Disabled, with its reason for a name, where the core has no Arroxy view of
 * the page; on a narrow toolbar its choices show their icons.
 */
function ViewSwitch({
  value,
  enabled,
  onPick,
}: {
  value: ViewChoice;
  enabled: boolean;
  onPick: (v: ViewChoice) => void;
}) {
  const x = useText();
  const none = x.t("explore.view.none");
  const native = useNativeHint(none);
  const group = (
    <ToggleGroup
      value={[value]}
      onValueChange={(v) => v[0] && onPick(v[0] as ViewChoice)}
      size="sm"
      variant="outline"
      spacing={0}
      disabled={!enabled}
      aria-label={enabled ? x.t("explore.view.label") : none}
      className={enabled ? "shrink-0" : "pointer-events-none shrink-0"}
    >
      <Hinted
        hint={x.t("explore.view.arroxyHint")}
        render={<ToggleGroupItem value="arroxy" aria-label={x.t("explore.view.arroxy")} />}
      >
        <AppMark className="size-4" />
        <span className="@max-[60.57em]/bar:hidden">{x.t("explore.view.arroxy")}</span>
      </Hinted>
      <Hinted
        hint={x.t("explore.view.originalHint")}
        render={<ToggleGroupItem value="original" aria-label={x.t("explore.view.original")} />}
      >
        <Globe aria-hidden />
        <span className="@max-[60.57em]/bar:hidden">{x.t("explore.view.original")}</span>
      </Hinted>
    </ToggleGroup>
  );
  return enabled ? (
    group
  ) : (
    <Tooltip>
      <TooltipTrigger render={<span className="shrink-0" />} title={native}>
        {group}
      </TooltipTrigger>
      <TooltipContent>{none}</TooltipContent>
    </Tooltip>
  );
}

export function ExploreScreen({ downloads }: { downloads: OpenDownload }) {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const act = useAct(); // for a visit's download, tried again
  const [spare, setSpare] = useState(remembered(spareKey) !== "1");
  const [linkMenu, setLinkMenu] = useState(remembered(linkMenuKey) === "2");
  const [zooming, setZooming] = useState(false);
  const explore = s.explore;
  const area = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const e = useExploreState(explore ?? noExplore);
  const top = useTopRow();
  const tall = useTallRow();
  // Which view the person chose, and where the Arroxy view is: it moves over
  // its own places and never sends the shell's page anywhere, so browsing in it
  // makes no request of the site's the person didn't ask for. It shows while
  // chosen and on a place; the shell's page is loaded only for the Original.
  const [choice, setChoice] = useState<ViewChoice>(storedView);
  const { history, reloads, opened } = useArroxyView();
  const place = placeOf(history);
  // A core that turns the YouTube view off (areas.ts) leaves Explore the
  // site itself, with no switch; so does one not yet asked.
  const off = useOff();
  const viewOn = off !== undefined && !off.has("youtube_view");
  const arroxy = viewOn && choice === "arroxy" && history.active && place !== undefined;
  // As it comes on screen with a page or a view, and once the device is known.
  useEffect(() => {
    if (arroxy || e.url !== "") s.exploreOpened();
  }, [arroxy, e.url, s]);
  const choiceNow = useRef(choice);
  choiceNow.current = choice;
  // The shell's page is one the view opened, such as a video: Back there returns to the view.
  const returnable = !arroxy && opened !== undefined && e.url === opened;
  const Shielded = shields[e.adBlock].icon;
  const arroxyNow = useRef(arroxy);
  arroxyNow.current = arroxy;
  // The keys and mouse buttons that move a page back, forward or reload it move the view's own places
  // while it shows, as the shell does for its page, and Back returns from a page the view opened;
  // not while a text field has the keys, nor behind a menu, dialog or pane, nor for a widget that
  // took the key itself, nor with focus in another part of the window.
  useEffect(() => {
    if (!arroxy && !returnable) return;
    const mac = /Mac/i.test(navigator.platform);
    const back = () => {
      if (arroxy) return arroxyView.back();
      pick("arroxy");
      arroxyView.resume();
    };
    const mine = (el: EventTarget | null) => {
      if (el === document.body || el === null) return true;
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
        return false;
      if (
        el.closest(
          "[role=dialog], [role=alertdialog], [role=menu], [data-pane], [data-downloads-panel]",
        )
      )
        return false;
      return root.current?.contains(el) === true;
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || !mine(ev.target)) return;
      const primary = mac ? ev.metaKey : ev.ctrlKey;
      const k = ev.key;
      if ((primary && k.toLowerCase() === "r") || k === "F5") {
        if (!arroxy) return;
        ev.preventDefault();
        if (!ev.repeat) arroxyView.reload();
        return;
      }
      if (mac ? primary && k === "[" : ev.altKey && k === "ArrowLeft") back();
      else if (arroxy && (mac ? primary && k === "]" : ev.altKey && k === "ArrowRight"))
        arroxyView.forward();
      else return;
      ev.preventDefault();
    };
    const mouse = (ev: MouseEvent) => {
      if (ev.defaultPrevented || (ev.button !== 3 && ev.button !== 4) || !mine(ev.target)) return;
      if (ev.button === 4 && !arroxy) return;
      ev.preventDefault();
      if (ev.button === 3) back();
      else arroxyView.forward();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mouseup", mouse);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mouseup", mouse);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the choice setter is this screen's own and never changes
  }, [arroxy, returnable]);
  // Whether the core has an Arroxy view of an address, asked without a request to the site.
  const viewableAt = (url: string) =>
    viewOn
      ? s.sitePage(url, { recognize: true }).then(
          (p) => p.viewable,
          () => false,
        )
      : Promise.resolve(false);
  // The page the shell shows, and whether it has a view: the answer counts for that address only.
  const [recognized, setRecognized] = useState<{ url: string; viewable: boolean }>();
  useEffect(() => {
    if (e.url === "") return;
    let live = true;
    void viewableAt(e.url).then((viewable) => {
      if (!live) return;
      setRecognized({ url: e.url, viewable });
      // A page the shell's own browsing reached, which the person left to the Arroxy view.
      if (viewable && choiceNow.current === "arroxy" && !arroxyNow.current)
        arroxyView.visit({ address: e.url });
    });
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `s` changes with every record; the answer depends on the address and whether the core has the view
  }, [e.url, viewOn]);
  const nativeViewable = recognized?.url === e.url && recognized.viewable;
  const pick = (v: ViewChoice) => {
    setChoice(v);
    keepView(v);
  };
  // The first time, Explore opens on the search engine's home; not before the core says
  // whether it has the view, so a chosen view never shows the site's page first.
  const shot = usePage(area, explore, homeOf(s.prefs.searchEngine), !arroxy && off !== undefined);
  // The address the toolbar shows and Download adds: the view's own while it shows.
  const address = arroxy ? (place !== undefined && "address" in place ? place.address : "") : e.url;
  const kindOf = usePageKind(arroxy && address !== "" ? address : undefined);
  const offeredByScreen = useWatchDownload(
    arroxy && kindOf?.kind === "watch" ? address : undefined,
  );
  // Pressed once, a Download adds once; the buttons rest while it does.
  const [adding, setAdding] = useState(false);
  const busy = useRef(false);
  // The next download's one-time changes, made in Just this once: they go once it is added,
  // or the page changes.
  const [once, setOnce] = useState<Draft>({});
  const [picked, setPicked] = useState<string>();
  // Whether the profile picker was opened on this page, and whether it is open now.
  const [ownDownload, setOwnDownload] = useState(false);
  const pickerOpen = useRef(false);
  // An add the core left out for a copy already in Downloads, said under the toolbar until the
  // next add or page: that copy, and the add to send again.
  const [repeat, setRepeat] = useState<{
    readonly action: Action;
    readonly of: ReturnType<typeof inDownloadsOf>[number];
  }>();
  const downloadButton = useRef<HTMLButtonElement>(null);
  // Add it again goes with its note, leaving focus on nothing: once Download is back, focus goes
  // to it.
  const refocus = useRef(false);
  useEffect(() => {
    if (adding || !refocus.current) return;
    refocus.current = false;
    const now = document.activeElement;
    if (now === null || now === document.body) downloadButton.current?.focus();
  }, [adding]);
  // The address on screen now; none once Explore is left.
  const shows = useRef<string>(undefined);
  useEffect(() => {
    shows.current = address;
    setOnce({});
    setPicked(undefined);
    setOwnDownload(pickerOpen.current);
    setRepeat(undefined);
    return () => {
      shows.current = undefined;
    };
  }, [address]);
  // What the page's link names and the adds it offers, with the one-time changes, as the core
  // reads it without asking the site.
  const payload = {
    of: {
      _tag: "add",
      inputs: [{ _tag: "link", url: address }],
      ...(Object.keys(once).length ? { choices: once } : {}),
      ...(picked === undefined ? {} : { profile: picked }),
    },
  } as unknown as PlanPayload;
  const { plan, waiting, failed } = usePlanWait(
    payload,
    // Planned again when a line of the list changes, the device's own profile among them, and
    // when a download of its item starts, ends or goes, so Download again follows Downloads.
    linesNow(s),
    true,
    { follow: true },
  );
  // The plan shown isn't this page's and picks' own: its answer is on its way, or the core
  // refused it, and the plan before stands in.
  const standsIn = waiting || failed !== undefined;
  const planned = plan?.planned[0];
  const page = planned?.input;
  // On a video's Watch screen the toolbar's one Download is the screen's, of its look-up, once
  // the look-up offers it, so the two never make two downloads; the screen's line under the player
  // then holds the profile and its changes, so the toolbar offers none of its own. An address
  // that also names a list keeps the toolbar's two adds, the video's alone and the list's. A page
  // whose picker was opened before the offer came keeps the toolbar's own Download, so the picker
  // neither closes under the pointer nor loses what was picked in it.
  const inList = ["download_item", "download_list"].every((c) =>
    page?.actions.some((a) => a.code === c),
  );
  const watched = inList || ownDownload ? undefined : offeredByScreen;
  // The download a visit for access is for, tried again by its own action.
  const visits = e.signInAction === "get_access" ? e.signInTask : undefined;
  const visitor = useNamedTasks({ ids: visits === undefined ? [] : [visits] }).tasks[0];
  if (!explore)
    return (
      <div className="grid flex-1 place-items-center p-6 text-sm text-muted-foreground">
        {x.t("explore.desktopOnly")}
      </div>
    );
  const profile = activeProfileOf(s.profiles, planned?.profile?.key ?? s.prefs.activeProfile);
  const site = e.signingIn ? x.name.site(e.signingIn) : "";
  const { asks } = e;
  const tryAgain = visitor?.actions.find((a) => a.code === "try_now" || a.code === "retry");
  const offered = (code: string) => page?.actions.find((a) => a.code === code);
  const [item, list, download, ask, addPaused] = [
    "download_item",
    "download_list",
    "download",
    "download_ask",
    "download_paused",
  ].map(offered);
  // A page you have: its Download is the plan's Download again, which makes another copy, never
  // one that ends as a duplicate. One in Downloads keeps Download, which says so under the
  // toolbar with Show and Add it again.
  const had = page?.verdict?._tag === "had";
  // Search results: a page to find something on, whose whole list nobody means by a press of
  // Download here. Choose… still takes from them, and a pasted link of them takes the top one.
  const isResults = (p: typeof page) => p?.list?.kind === "search";
  const results = isResults(page);
  const [again, againPaused] = had
    ? ["download_again", "download_again_paused"].map(offered)
    : [undefined, undefined];
  const plain = again ?? download;
  // The toolbar's Download again: its own, or the Watch screen's it presses.
  const shownAgain = watched
    ? watched.action.code === "download_again"
      ? watched.action
      : undefined
    : again;
  const paused = againPaused ?? addPaused;
  const rests = adding || results || !(watched ?? plain);
  const add = async (a: Action | undefined, anew?: true) => {
    if (a === undefined || busy.current) return;
    busy.current = true;
    setAdding(true);
    setRepeat(undefined);
    try {
      // A sign-in just made on the page reaches the core first; the add
      // goes even when the cookies didn't.
      await explore.do({ _tag: "push" }).catch(() => {});
      // While the plan shown stands in for the latest page and picks, a Download pressed then
      // sends what the core plans for them as they are now, or its refusal. A Watch screen's
      // Download is the screen's own press (`pressWatched`), never sent here. Add it again
      // sends the action its Download sent, whose picks have gone since.
      const { code } = a;
      const latest = standsIn && !anew ? (await s.plan(payload)).planned[0]?.input : undefined;
      // The page became search results meanwhile, whose own Download is off.
      if (isResults(latest) && a !== ask) return;
      const now = standsIn && !anew ? latest?.actions.find((b) => b.code === code) : a;
      if (now === undefined) return;
      const r = await addBeside((told) =>
        s.send(now, anew ? againFills(now) : [], { shows: ["in_downloads"], ...told }),
      );
      const made = r?.added?.[0];
      // Not over Arroxy's view, whose rows have menus of their own.
      if (made !== undefined && !arroxyNow.current) {
        const said = remembered(linkMenuKey);
        if (said === "1") setLinkMenu(true);
        if (said === null || said === "1") remember(linkMenuKey, said === null ? "1" : "2");
      }
      // Choose… asks in the panel at once, unless the person left Explore meanwhile.
      if (made !== undefined && a === ask && shows.current !== undefined) openDownload(made);
      // The toolbar and its changes are another page's by now, or gone: a toast says instead that
      // the link is already in Downloads, which `shows` kept out of the add's own.
      if (shows.current !== address) {
        const kept = r?.skipped?.filter((k) => k.code === "in_downloads") ?? [];
        const lines = skipsOf(kept).map((l) => ({ ...l, about: address }));
        if (lines.length > 0) s.toast({ key: "toast.notAdded", lines });
        return;
      }
      // A link already in Downloads is said under the toolbar, with that copy and Add it again.
      const of = inDownloadsOf(r)[0];
      if (of !== undefined) setRepeat({ action: now, of });
      // An add that made nothing, which its toast says why, leaves the changes for the next press.
      else if (r?.added?.length === 0) return;
      setOnce({});
      setPicked(undefined);
    } catch (e) {
      s.toast(unsavedToast(unsavedBy(e)));
    } finally {
      busy.current = false;
      setAdding(false);
    }
  };
  // On a Watch screen the toolbar's Download is the screen's own press, which says there what
  // the core answered.
  const pressWatched = async (w: WatchDownload) => {
    if (busy.current) return;
    busy.current = true;
    setAdding(true);
    try {
      await w.press();
    } finally {
      busy.current = false;
      setAdding(false);
    }
  };
  // A toolbar button's press. A double click's second click counts for none: once the first is
  // answered the button may send another call (the picks cleared, or the Watch screen's Download
  // gone), which would make another copy.
  const onPress = (run: () => Promise<void>) => () => {
    if (!repeatedClick()) void run();
  };
  // Where an address typed or picked opens: in the Arroxy view where the person
  // chose it and the core has a view of it; else the shell's page goes there.
  // Only the newest of the addresses asked for opens, and what the person chose when the answer
  // comes decides where, not what they had chosen when they asked.
  const navigate = async (url: string) => {
    const ask = arroxyView.ask();
    arroxyView.forget();
    const inView = choiceNow.current === "arroxy" && (await viewableAt(url));
    if (!arroxyView.current(ask)) return;
    if (inView && choiceNow.current === "arroxy") return arroxyView.visit({ address: url });
    arroxyView.park();
    void explore.do({ _tag: "go", url });
  };
  // A link the Original opens from the view: Back there returns to the view's place.
  const toOriginal = (url: string) => {
    pick("original");
    arroxyView.leaveFor(url);
    void explore.do({ _tag: "go", url });
  };
  // A video the view lists: its Watch screen where the core has one, else the Original, as asked
  // last, as for an address typed.
  const watch = async (url: string) => {
    const ask = arroxyView.ask();
    const inView = await viewableAt(url);
    if (!arroxyView.current(ask)) return;
    if (inView) arroxyView.visit({ address: url });
    else toOriginal(url);
  };
  // Flipping loads the shell's page only for the Original, at the view's address;
  // flipping to the view shows the address the shell's page is on.
  const flip = (v: ViewChoice) => {
    arroxyView.supersede();
    pick(v);
    if (
      v === "original" &&
      arroxy &&
      place !== undefined &&
      "address" in place &&
      place.address !== e.url
    )
      void explore.do({ _tag: "go", url: place.address });
    if (v === "arroxy" && nativeViewable) arroxyView.visit({ address: e.url });
  };
  // The panel's side is the screen's own, whatever way the language reads.
  const panelAtStart = (s.prefs.downloadsSide === "left") === (x.dir === "ltr");
  const openDownload = (id: string) => downloads.onSelect(id, [id]);
  const lookUp = results ? ask : (list ?? plain ?? item);
  const named = profile && { profile: profileName(x.t, profile) };
  // Download again says so in its hint too, since its word is hidden where the toolbar is narrow.
  const hint = again
    ? x.joined([x.action(again), named?.profile])
    : named
      ? x.t("explore.downloadHint", named)
      : x.t("explore.downloadPageHint");
  const menuName = named ? x.t("switcher.label", named) : x.t("switcher.labelNone");
  const ProfileIcon = profile ? profileIcon(profile) : Download;
  // The profiles and Just this once show what the page's own Download would do.
  const heardPicker = (open: boolean) => {
    pickerOpen.current = open;
    if (open) setOwnDownload(true);
  };
  // The two adds' words show only where the row holds them beside all else, in the language with
  // the longest, and never while the zoom is open.
  const addWords = zooming ? "sr-only" : "@max-[75.4em]/bar:sr-only";
  // The download carries one-time changes: a dot on its button says so.
  const changed = Object.keys(once).length ? (
    <span
      role="img"
      aria-label={x.t("explore.withChanges")}
      className="size-1.5 shrink-0 rounded-full bg-primary-foreground"
    />
  ) : null;
  return (
    <div ref={root} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <h1 className="sr-only">{x.t("nav.explore")}</h1>
      {/* On a narrow toolbar the address gives way first, then the controls after it wrap to a second line, in the order they are read. */}
      <OverPage.Provider value={!arroxy && off !== undefined}>
        <div
          ref={tall}
          className={cn(
            // Its own least height, whatever it tells the rows beside it.
            // An `em` of the row's queries grows with larger text and never shrinks with smaller, as
            // its icons don't.
            "[--top-row-height:3rem] @container/bar flex min-h-12 flex-wrap text-[length:calc(0.875rem*var(--words))] items-center gap-1 border-b px-(--row-pad) py-1.5 [--row-pad:0.5rem]",
            top,
          )}
          role="toolbar"
        >
          <SidebarToggle />
          {panelAtStart ? <PanelButton closeOther={downloads.closeOther} /> : null}
          <HomeMenu
            engine={s.prefs.searchEngine}
            go={(url) => void navigate(url)}
            following={
              viewOn
                ? () => {
                    pick("arroxy");
                    arroxyView.visit({ following: true });
                  }
                : undefined
            }
          />
          {/* Back, Forward and Reload act on what shows: the view's own places, or the shell's page. */}
          <IconButton
            hint={x.t("explore.back")}
            disabled={arroxy ? !canBack(history) : !(e.canBack || returnable)}
            onClick={() => {
              if (arroxy) return arroxyView.back();
              if (!returnable) return void explore.do({ _tag: "back" });
              pick("arroxy");
              arroxyView.resume();
            }}
          >
            <ArrowLeft className="rtl:-scale-x-100" aria-hidden />
          </IconButton>
          <IconButton
            hint={x.t("explore.forward")}
            disabled={arroxy ? !canForward(history) : !e.canForward}
            onClick={() => (arroxy ? arroxyView.forward() : explore.do({ _tag: "forward" }))}
          >
            <ArrowRight className="rtl:-scale-x-100" aria-hidden />
          </IconButton>
          <IconButton
            hint={x.t("explore.reload")}
            onClick={() => (arroxy ? arroxyView.reload() : explore.do({ _tag: "reload" }))}
          >
            <RefreshCw className={!arroxy && e.loading ? "animate-spin" : ""} aria-hidden />
          </IconButton>
          <form
            // At least so wide, and all of it still fits one row in a window as it first opens, also
            // beside the window's own buttons on Windows and Linux, with downloads counted at the
            // row's end and Download again on the button, in the language with the longest words.
            className={cn(
              "relative mx-1 flex-1",
              // The open zoom takes its room from the address and Download's word, so the page under them stays put.
              zooming
                ? "min-w-[min(4rem,calc(100%-0.5rem))]"
                : "min-w-[min(6rem,calc(100%-0.5rem))]",
            )}
            // An address reads left to right in every language, its lock beside its start.
            dir="ltr"
            onSubmit={(ev) => {
              ev.preventDefault();
              const text = new FormData(ev.currentTarget).get("address");
              void navigate(
                addressOf(
                  String(text ?? ""),
                  s.prefs.searchEngine,
                  s.allSignIns.flatMap((r) => r.hosts),
                ),
              );
            }}
          >
            {address.startsWith("https://") ? (
              <Lock
                className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
            ) : null}
            <AddressInput
              address={address}
              label={x.t("explore.address")}
              empty={x.t("explore.addressEmpty", {
                engine: x.t(`settings.engine.${engineOf(s.prefs.searchEngine)}`),
              })}
            />
          </form>
          {viewOn ? (
            <ViewSwitch
              value={arroxy ? "arroxy" : "original"}
              enabled={arroxy || nativeViewable}
              onPick={flip}
            />
          ) : null}
          <IconButton
            hint={x.t(shields[e.adBlock].hint)}
            label={x.t("explore.adBlock")}
            pressed={e.adBlock !== "off"}
            onClick={() => explore.do({ _tag: "adBlock", on: e.adBlock === "off" })}
          >
            <Shielded className={e.adBlock === "failed" ? "text-warning" : undefined} aria-hidden />
          </IconButton>
          <PageZoom
            zoom={e.pageZoom}
            set={(z) => void explore.do({ _tag: "pageZoom", pageZoom: z })}
            open={zooming}
            setOpen={setZooming}
          />
          {/* Where words are hidden, only icons show and the words stay for readers, so the toolbar stays one line. */}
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
                      onClick={onPress(() => add(again ?? item))}
                    />
                  }
                >
                  <Download aria-hidden />
                  <span className={addWords}>{x.action(again ?? item)}</span>
                </Hinted>
                <Hinted
                  hint={
                    named
                      ? x.t("explore.listHint", { action: x.action(list), ...named })
                      : x.action(list)
                  }
                  render={<Button size="sm" disabled={adding} onClick={onPress(() => add(list))} />}
                >
                  <ListVideo aria-hidden />
                  <span className={addWords}>{x.action(list)}</span>
                  {changed}
                </Hinted>
              </>
            ) : (
              <Hinted
                hint={
                  watched
                    ? x.t("explore.watch.toolbarHint")
                    : page && !plain
                      ? x.t("explore.notTaken")
                      : results
                        ? x.t("explore.openOne")
                        : hint
                }
                render={
                  <Button
                    ref={downloadButton}
                    size="sm"
                    // Its hint says why it is off, so it takes the pointer and the focus, and
                    // leaves the window's keys theirs, which `focusableWhenDisabled` would take.
                    aria-disabled={rests || undefined}
                    className="aria-disabled:opacity-50 aria-disabled:hover:bg-primary aria-disabled:active:translate-y-0!"
                    onClick={
                      rests
                        ? undefined
                        : onPress(() => (watched ? pressWatched(watched) : add(plain)))
                    }
                  />
                }
              >
                {watched ? (
                  <Download className={cn(!zooming && "@max-[60.57em]/bar:hidden")} aria-hidden />
                ) : (
                  <>
                    <ProfileIcon className="@max-[60.57em]/bar:hidden" aria-hidden />
                    {zooming ? (
                      <Download className="@min-[60.57em]/bar:hidden" aria-hidden />
                    ) : null}
                  </>
                )}
                <span className={cn(zooming && "@max-[60.57em]/bar:sr-only")}>
                  {shownAgain ? x.action(shownAgain) : x.t("explore.download")}
                </span>
                {watched ? null : changed}
              </Hinted>
            )}
            {watched ? null : (
              <ProfileSwitcher
                onOpenChange={heardPicker}
                own={{
                  value: profile?.ref.key ?? "",
                  onPick: setPicked,
                  downloads: 1,
                  title: x.t("add.site.title", coversValues(1)),
                  scope: x.t("add.site.scopeOnly", coversValues(1)),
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
                grouped
                foot={
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={adding || results || !paused}
                    onClick={onPress(() => add(paused))}
                  >
                    <ListPlus aria-hidden />
                    {againPaused ? x.action(againPaused) : x.t("add.paused")}
                  </Button>
                }
              />
            )}
          </ButtonGroup>
          {watched ? null : (
            <JustThisOnce
              look="icon"
              values={once}
              onChange={setOnce}
              resolved={planned?.choices}
              saves={planned?.actions ?? []}
              downloads={list && !item ? "list" : 1}
              oneItem={page?.names === "item"}
              profile={profile?.ref.key}
              onOpenChange={heardPicker}
            />
          )}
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
                onClick={onPress(() => add(ask))}
              />
            }
          >
            <Wand2 aria-hidden />
          </Hinted>
          {panelAtStart ? null : <PanelButton closeOther={downloads.closeOther} />}
        </div>
      </OverPage.Provider>
      <div data-ground="panel">
        {e.problem ? (
          <Problem problem={e.problem} reload={() => void explore.do({ _tag: "reload" })} />
        ) : null}
        {/* Its copy removed, as from another window, it has nothing to show. */}
        {repeat && (s.downloadsComing || s.tasks.some((t) => t.ref.id === repeat.of)) ? (
          <p className="border-b px-3 py-2 text-sm text-muted-foreground" role="status">
            <VerdictNote
              v={{ _tag: "in_downloads", task: repeat.of }}
              show={openDownload}
              again={() => {
                refocus.current = true;
                void add(repeat.action, true);
              }}
            />
          </p>
        ) : null}
        {asks ? (
          <Bar
            look={looks.info}
            actions={
              <>
                <Button
                  size="xs"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => explore.do({ _tag: "answerDownload", id: asks.id, take: true })}
                >
                  {x.t("explore.download")}
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={x.t("common.dismiss")}
                  onClick={() => explore.do({ _tag: "answerDownload", id: asks.id, take: false })}
                >
                  <X aria-hidden />
                </Button>
              </>
            }
          >
            <span className="line-clamp-2 [overflow-wrap:anywhere]">
              <bdi>{asks.site}</bdi> · <bdi>{asks.name}</bdi>
            </span>
          </Bar>
        ) : null}
        {e.signingIn ? (
          <div className="flex items-center gap-2 border-b bg-primary/10 px-3 py-2 text-sm">
            <KeyRound className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              {x.t(signInLines[e.signInAction ?? "sign_in"], { site })}
            </span>
            {visitor && tryAgain ? (
              <Button
                size="xs"
                className="shrink-0"
                onClick={() => {
                  void act(tryAgain);
                  void explore.do({ _tag: "endSignIn" });
                  go("queue", { task: visitor.ref.id });
                }}
              >
                {x.t("explore.tryAgain")}
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                className="shrink-0"
                onClick={() => {
                  void explore.do({ _tag: "endSignIn" });
                  go("signIns");
                }}
              >
                {x.t("explore.backToSignIns")}
              </Button>
            )}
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
              variant="outline"
              className="shrink-0"
              onClick={() => {
                setSpare(false);
                remember(spareKey, "1");
              }}
            >
              {x.t("explore.gotIt")}
            </Button>
          </div>
        ) : linkMenu && !arroxy ? (
          <Bar
            look={looks.info}
            actions={
              <Button
                size="xs"
                variant="outline"
                className="shrink-0"
                onClick={() => {
                  setLinkMenu(false);
                  remember(linkMenuKey, "3");
                }}
              >
                {x.t("explore.gotIt")}
              </Button>
            }
          >
            {x.t("explore.linkMenu")}
          </Bar>
        ) : null}
      </div>
      <PageAndDownloads
        downloads={downloads}
        site={!arroxy}
        page={(covered, over) => (
          // The shell lays Explore's page over this area; covered, its picture shows here.
          <div
            ref={area}
            data-covered={covered || undefined}
            data-over={over || undefined}
            data-ground="panel"
            className="relative grid flex-1 place-items-center bg-muted/40 text-sm text-muted-foreground"
          >
            {arroxy ? (
              <ShowDownload.Provider value={openDownload}>
                <ArroxyView
                  does={{
                    address,
                    following: place !== undefined && "following" in place,
                    showFollowing: () => arroxyView.visit({ following: true }),
                    reloads,
                    open: (url) => arroxyView.visit({ address: url }),
                    watch: (url) => void watch(url),
                    original: toOriginal,
                    lookUp: lookUp === undefined ? undefined : () => void add(lookUp),
                    recognized: kindOf,
                  }}
                />
              </ShowDownload.Provider>
            ) : shot ? (
              <img src={shot} alt="" className="absolute inset-0 size-full" draggable={false} />
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Globe className="size-8" aria-hidden />
                {x.t("explore.pageHere")}
              </div>
            )}
          </div>
        )}
      />
    </div>
  );
}

/**
 * The address bar's field, named `address` in its form: the page's address,
 * or what is typed over it.  A page changes its address by itself, as a
 * redirect or YouTube's next video does: what is being typed stays through
 * that, and gives way to the new address once it is sent or the field left.
 * While another app or the page has the keys it stays too, until the address
 * changes again.  The click that enters the field picks the whole address,
 * for a paste to replace, and Escape puts the page's address back.
 */
function AddressInput({
  address,
  label,
  empty,
}: {
  address: string;
  label: string;
  /** What the field says while nothing is in it. */
  empty: string;
}) {
  const [typed, setTyped] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  // The address being typed over, while one is; and whether the text was sent.
  const over = useRef<string>(undefined);
  const sent = useRef(false);
  // Whether a click now enters the field, though it may hold the focus: after
  // Enter, or once the window has the keys again.
  const entering = useRef(false);
  // Whether the window lost the keys with the field in focus.
  const away = useRef(false);
  // Whether all of it is picked, which a new address in it keeps so.
  const whole = useRef(false);
  const pick = () => {
    whole.current = true;
    field.current?.select();
  };
  useEffect(() => {
    if (over.current === undefined) setTyped(undefined);
  }, [address]);
  useLayoutEffect(() => {
    if (whole.current && document.activeElement === field.current) field.current?.select();
  }, [address, typed]);
  return (
    <Input
      ref={field}
      name="address"
      value={typed ?? address}
      onChange={(ev) => {
        over.current ??= address;
        sent.current = false;
        whole.current = false;
        setTyped(ev.target.value);
      }}
      onSelect={(ev) => {
        const { selectionStart, selectionEnd, value } = ev.currentTarget;
        whole.current = value !== "" && selectionStart === 0 && selectionEnd === value.length;
      }}
      onFocus={() => {
        const back = away.current;
        away.current = false;
        entering.current = typed === undefined || sent.current;
        if (!entering.current) over.current = address;
        // With the window's own focus the caret is still where it was.
        else if (!back) pick();
      }}
      onMouseDown={(ev) => {
        const el = ev.currentTarget;
        const enters =
          entering.current ||
          (document.activeElement !== el && (typed === undefined || sent.current));
        if (!enters || ev.button !== 0) return;
        // A press on picked text would drag that text, and drop the pick only once let go.
        if (document.activeElement === el) el.setSelectionRange(0, 0);
        const up = () => {
          entering.current = false;
          // A drag over part of it picks that part.
          if (el.selectionStart === el.selectionEnd) pick();
        };
        window.addEventListener("mouseup", up, { once: true });
      }}
      onBlur={(ev) => {
        away.current = document.activeElement === ev.currentTarget;
        if (!away.current && over.current !== undefined && over.current !== address)
          setTyped(undefined);
        over.current = undefined;
      }}
      onKeyDown={(ev) => {
        // Enter may end a composition rather than send the form.
        if (ev.nativeEvent.isComposing) return;
        entering.current = false;
        if (ev.key === "Escape" && typed !== undefined && typed !== address) {
          // Its own step back: a second Escape is the window's.
          ev.preventDefault();
          ev.stopPropagation();
          over.current = undefined;
          whole.current = true;
          setTyped(undefined);
          return;
        }
        if (ev.key !== "Enter") return;
        over.current = undefined;
        sent.current = true;
        // The field keeps the focus, so the next click is the one that enters it.
        entering.current = true;
      }}
      className="h-8 ps-8 font-mono text-xs placeholder:font-sans placeholder:[unicode-bidi:plaintext]"
      placeholder={empty}
      aria-label={label}
    />
  );
}

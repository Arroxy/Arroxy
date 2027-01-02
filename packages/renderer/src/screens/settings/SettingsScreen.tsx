// Settings: this device's preferences, the core's settings, the user's
// defaults, updates and tools, and help, laid out as DESIGN.md says
// ("Settings take T3 Code's settings layout"). A core setting reads its
// value, else what Arroxy ships, and writes through `edit`; Reset is its
// record's `unset`. A setting a newer core serves that this window doesn't
// place shows under Other, by its own message.
import {
  Fragment,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { LoginOff } from "@arroxy/client/bridge";
import { isPlace } from "@arroxy/contract/base";
import {
  Captions,
  Clapperboard,
  Compass,
  Cpu,
  Download,
  FolderTree,
  Gauge,
  Hourglass,
  Globe,
  HardDrive,
  Heart,
  Info,
  Library as LibraryIcon,
  ListOrdered,
  ListVideo,
  type LucideIcon,
  Magnet,
  Mic,
  Monitor,
  Palette,
  PanelLeft,
  Paperclip,
  Pin,
  Radar,
  RefreshCw,
  RotateCcw,
  Rocket,
  ScrollText,
  Search,
  Share2,
  ShieldCheck,
  Signpost,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Zap,
} from "lucide-react";
import { servesLinks } from "@/view/links";
import { type At, type SettingsAt, useGo, useGoBackPane } from "@/view/nav";
import { useUpdate, useUpdateLine } from "@/view/update";
import {
  FindCtx,
  FindScope,
  foundRows,
  hideWhenEmpty,
  scoreOf,
  useFind,
  useTitleFits,
} from "@/components/find";
import { SignInOptions } from "@/screens/signins/SignInsScreen";
import { AppMark } from "@/components/app-mark";
import { DiscordMark, GitHubMark, TelegramMark } from "@/components/brand-icons";
import { Hinted } from "@/components/hint";
import { ListGrid, useListRow } from "@/components/list-grid";
import { ListPage } from "@/components/list-page";
import { numberTyped } from "@/view/value";
import { usePlan } from "@/view/plan";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Group, Row, rowControl, SidebarToggle } from "@/components/page";
import { NoticeLine } from "@/components/notice";
import { SavedInput } from "@/components/saved-input";
import { SpeedField } from "@/components/speed-field";
import { keysText } from "@/components/shortcut";
import { OfferedRow } from "@/components/offered-notes";
import { UpdateButtons } from "@/components/update-buttons";
import { UpdateDetails } from "@/components/update-details";
import { keysOf, useCommand } from "@/commands/dispatch";
import {
  type Action,
  type EditItem,
  type Setting,
  type PlanPayload,
  type Shell,
  useOff,
  useStore,
} from "@/store";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { useValueText } from "@/screens/choices/words";
import { engines } from "@/view/explore";
import { useAct, useActionText } from "@/view/action";
import { useEdit } from "@/view/edit";
import { usePick } from "@/view/pick";
import { usePress } from "@/view/press";
import { unsaved, type Unsaved } from "@/view/refused";
import { UnsavedLine } from "@/view/said";
import { FolderField } from "@/screens/choices/FolderField";
import { useReveal } from "@/screens/choices/openSections";
import { activeProfileOf, profileName } from "@/view/profile";
import { TopRow } from "@/view/topRow";
import { isTorrentPage, torrentKeys } from "@/view/torrentPages";
import { usePrefReset, useRestorable } from "./device";
import { Questions } from "./Questions";
import { ThisComputer, useHotkeyReading } from "./ThisComputer";
import { useTray } from "./tray";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { termsText } from "@arroxy/client/terms";
import { useTermsPoints } from "@/screens/firstStart/Terms";
import { codeKey, settingHintText } from "@arroxy/client/text";
import { ComingHere, useComesLater } from "@/screens/coming/ComingHere";
import { AiLater } from "./ai/AiLater";
import { AnswerSettings } from "./ai/Answers";
import { AiSources } from "./ai/Sources";
import { Appearance } from "./Appearance";
import { Defaults, DefaultsProvider, PinnedDefaults } from "./Defaults";
import { Logs } from "./Logs";
import { headings, landing, type Page, pageOfChoice } from "./pages";
import { Models } from "./models/Models";
import { Reset } from "./Reset";
import { SidebarPage } from "./Sidebar";
import { TitleLanguage } from "./TitleLanguage";
import { Tools } from "./Tools";
import { LibrarySection } from "./Library";
import { LinksPage } from "./Links";
import { TorrentSettings } from "./Torrents";
import { type LedSite, SiteLimitsPage } from "./SiteLimitsPage";

const icons: Record<Page, LucideIcon> = {
  appearance: Palette,
  sidebar: PanelLeft,
  computer: Monitor,
  library: LibraryIcon,
  explore: Compass,
  ai: Sparkles,
  voice: Mic,
  downloads: Download,
  links: Signpost,
  speed: Gauge,
  limits: Hourglass,
  converting: Cpu,
  network: Globe,
  torrentsGeneral: Magnet,
  torrentsSaving: HardDrive,
  torrentsSharing: Share2,
  torrentsCategories: FolderTree,
  torrentsSpeed: Gauge,
  torrentsLine: ListOrdered,
  torrentsConnection: Globe,
  torrentsFinding: Radar,
  torrentsPrivacy: ShieldCheck,
  torrentsItself: Zap,
  torrentsAdvanced: SlidersHorizontal,
  pinned: Pin,
  video: Clapperboard,
  subtitles: Captions,
  lists: ListVideo,
  extras: Paperclip,
  updates: RefreshCw,
  logs: ScrollText,
  about: Info,
};
// The settings this window places; any other the core serves goes under Other.
const placed = new Set([
  "load_limit",
  "speed_limit",
  "route",
  "sign_in_mode",
  "sign_in_use",
  "cookies_file",
  "browser",
  "slots.network",
  "slots.probe",
  "slots.cpu",
  "slots.gpu",
  "encoder",
  "encoders",
  "connections",
  "start_at_login",
  "app_menu_entry",
  "remove_done",
  "give_up_after",
  "related_videos",
  "show_tips",
  "title_language",
  "usage_reports",
  // On Site limits (SiteLimitsPage.tsx).
  "other_sites",
  // Its page over the window asks it, and About shows its text again.
  "terms",
  "library.look_in",
  "play_in",
  // Set by the pin beside each choice, in every choice editor (view/pins.ts).
  "pinned_choices",
  // Its page holds them (Links.tsx).
  "music_profile",
  "podcasts_profile",
  "pictures_profile",
  "sound_profile",
  // On AI; the two picks of an AI are made where it is used, and show there.
  "your_languages",
  "answer_length",
  "ready_questions",
  "notes_folder",
  "translator",
  "answers_model",
  ...torrentKeys,
]);

// More than any row can score, so a page that what is typed names comes before the others.
const NAMED = 10_000;
// Less than any row, a guess included.
const NONE = -NAMED;

/** A page's name where its heading doesn't stand over it: there is a Speed of torrents, and one of everything. */
const pageName = (x: ReturnType<typeof useText>, k: Page) => {
  const name = x.t(`settings.section.${k}`);
  return isTorrentPage(k) ? `${x.t("nav.torrents")} › ${name}` : name;
};

/** What to go to on a page once it shows: a row by its label, or one of the user's defaults by its choice. */
type Jump = { readonly label: string } | { readonly choice: string };

/** `at`: where a link into Settings lands (`landing`); `lines` and `from`: see `At`. */
export function SettingsScreen({
  at: open,
  lines,
  from,
}: {
  at?: SettingsAt | undefined;
  lines?: At["lines"];
  from?: At["from"];
}) {
  const x = useText();
  const s = useStore();
  const [at, setAt] = useState<Page>(() => landing(open).page);
  const [find, setFind] = useState("");
  // In less room, whether the page covers the list; while finding, the found rows do.
  const [opened, setOpened] = useState(open !== undefined);
  // The lines a link here marks, the first of which takes the focus: once, then forgotten, or a
  // row drawn anew, as by a search, would take it from what the person types in.
  const [marked, setMarked] = useState(lines);
  useEffect(() => {
    if (marked === undefined) return;
    const t = setTimeout(() => setMarked(undefined), 2500);
    return () => clearTimeout(t);
  }, [marked]);
  // A site on Site limits, where most are folded away.
  const [ledSite, setLedSite] = useState((): LedSite => {
    const { site } = landing(open);
    return site === undefined ? undefined : { site };
  });
  const pick = (k: Page) => {
    setFind("");
    setMarked(undefined);
    setAt(k);
    setOpened(true);
    setLed(undefined);
    setLedSite(undefined);
  };
  const q = find.trim();
  // Library's page shows while the core serves its setting, which a core
  // that turns the library off doesn't.
  const libraryServed = s.settings.some(
    (r) => r.ref.key === "library.look_in" && r.notBuilt === undefined,
  );
  const torrentsServed = s.settings.some(
    (r) => r.ref.key === "torrents.asked" && r.notBuilt === undefined,
  );
  // AI's while the core makes texts or answers, in part or whole, or a later one will.
  const off = useOff();
  const aiLater = useComesLater("ask");
  const aiServed = off !== undefined && (aiLater || !(off.has("speech") && off.has("ai_sources")));
  const listed = headings
    .map((h) => ({
      ...h,
      pages: h.pages.filter(
        (k) =>
          (k !== "library" || libraryServed) &&
          (k !== "links" || servesLinks(s)) &&
          (!isTorrentPage(k) || torrentsServed) &&
          (k !== "ai" || aiServed) &&
          // Still to come, and then a part of what hears speech.
          (k !== "voice" || off?.has("speech") === false),
      ),
    }))
    // Torrents', where the core has none.
    .filter((h) => h.pages.length > 0);
  const pages = listed.flatMap((h) => h.pages);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // The row a link or Enter went to: scrolled to and marked once it shows,
  // then forgotten, which takes its mark away.
  const [jump, setJump] = useState<Jump | undefined>(() => {
    const { setting: key, ask, row, choice, site } = landing(open);
    if (choice !== undefined) return { choice };
    if (site !== undefined) return { label: x.name.site(site) };
    if (row !== undefined)
      return { label: row === "hotkey" ? x.pref("hotkeyOn") : x.t("settings.cli") };
    if (ask !== undefined) return { label: x.t(`settings.asks.${ask}`) };
    const setting = key === undefined ? undefined : s.settings.find((r) => r.ref.key === key);
    return setting
      ? { label: x.t(`code.setting.${key}`, { defaultValue: setting.message }) }
      : undefined;
  });
  // The choice it went to keeps its row while its page shows, even where it does nothing now.
  const [led, setLed] = useState(() => landing(open).choice);
  const toChoice = (choice: string, page = pageOfChoice(choice)) => {
    pick(page);
    setLed(choice);
    setJump({ choice });
  };
  // A row of a profile open beside Settings leads to the user's defaults here (useEditHost.ts).
  const lead = useRef(toChoice);
  lead.current = toChoice;
  useReveal(useCallback((choice: string) => lead.current(choice), []));
  useEffect(() => {
    if (!jump) return;
    let tries = 0;
    let t: ReturnType<typeof setTimeout> | undefined;
    let marked: HTMLElement | undefined;
    const look = () => {
      // Your defaults grow once the core says what they read: a row in them isn't there yet,
      // and one below them would move after it was scrolled to.
      if (body.current?.querySelector("section[aria-busy]"))
        return void (f = requestAnimationFrame(look));
      const row =
        "choice" in jump
          ? body.current?.querySelector<HTMLElement>(`[data-choice="${CSS.escape(jump.choice)}"]`)
          : [...(body.current?.querySelectorAll<HTMLElement>("[data-found]") ?? [])].find(
              (r) => r.dataset["found"] === jump.label && r.dataset["choice"] === undefined,
            );
      if (!row && tries++ < 10) return void (f = requestAnimationFrame(look));
      if (!row) return setJump(undefined);
      row.scrollIntoView({ block: "center" });
      // Focus goes to the row's control, so the keys change what was found.
      rowControl(row)?.focus({ preventScroll: true });
      marked = row;
      row.classList.add("bg-primary/10");
      t = setTimeout(() => setJump(undefined), 1500);
    };
    let f = requestAnimationFrame(look);
    return () => {
      cancelAnimationFrame(f);
      clearTimeout(t);
      marked?.classList.remove("bg-primary/10");
    };
  }, [jump]);
  // While Settings shows.
  useCommand("find", () => input.current?.focus());
  // Another page, or other rows found, starts at its top; a row gone to is scrolled to after.
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [at, q]);
  const toBest = () => {
    const found = foundRows(body.current);
    const partOf = (r: HTMLElement) => r.closest<HTMLElement>("[data-section]");
    // A page it names stands first, and the best of its own rows is meant.
    const named = found.filter((r) => partOf(r)?.dataset["named"]);
    const [first, ...rest] = named.length ? named : found;
    if (first === undefined) return;
    const row = rest.reduce((a, b) => (scoreOf(b) > scoreOf(a) ? b : a), first);
    const page = partOf(row)?.dataset["section"] as Page | undefined;
    // One of Sites' rows, which has no page here, is used where it was found.
    if (page === undefined) return void rowControl(row)?.focus();
    if (row.dataset["choice"] !== undefined) return toChoice(row.dataset["choice"], page);
    pick(page);
    if (page === "limits") setLedSite({ site: row.dataset["found"] ?? "" });
    setJump({ label: row.dataset["found"] ?? "" });
  };
  const shown = q === "" ? [at] : pages;
  const where = q !== "" ? x.t("settings.found") : pageName(x, at);
  return (
    <div data-edits-defaults className="flex min-h-0 min-w-0 flex-1 flex-col">
      <h1 className="sr-only">{x.t("settings.title")}</h1>
      <ListPage
        listWidth={14}
        onOpen={() => setOpened(true)}
        open={opened || q !== ""}
        onBack={() => {
          setFind("");
          setOpened(false);
        }}
        back={x.t("pane.backTo", { screen: x.t("settings.title") })}
        label={where}
        floats
        head={
          <TopRow className="flex h-12 items-center gap-1 border-b px-(--row-pad) [--row-pad:0.5rem]">
            <SidebarToggle />
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute start-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                ref={input}
                type="search"
                value={find}
                onChange={(e) => {
                  setFind(e.target.value);
                  setMarked(undefined);
                  setJump(undefined);
                }}
                onKeyDown={(e) => {
                  // An Enter that ends a word written in Japanese, Chinese or Korean isn't one to go.
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") toBest();
                  if (e.key === "Escape") setFind("");
                }}
                placeholder={x.t("settings.search")}
                aria-label={x.t("settings.findLabel")}
                aria-keyshortcuts="Control+F Meta+F"
                className="h-8 w-full ps-7 pe-1"
              />
              {find === "" ? (
                // The keys show where the placeholder leaves them room: a copy of it, unseen, holds
                // its place, and without room the keys wrap to a second line, which is cut off.
                <span
                  className="pointer-events-none absolute inset-y-0 start-7 end-3 flex flex-wrap items-center justify-end gap-x-2 overflow-hidden text-muted-foreground before:invisible before:me-auto before:h-8 before:text-base before:whitespace-nowrap before:content-[attr(data-placeholder)] md:before:text-sm"
                  data-placeholder={x.t("settings.search")}
                  aria-hidden
                >
                  <span dir="ltr" className="h-8 text-xs/8">
                    {keysText(keysOf("find"))}
                  </span>
                </span>
              ) : null}
            </div>
          </TopRow>
        }
        list={(how) => (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <ListGrid
              kind="listbox"
              pick={how}
              label={x.t("settings.sections")}
              rows={pages.map((k) => ({ key: k, ids: [k] }))}
              start={at}
              onPick={(k) => pick(k as Page)}
              onOpen={(k) => pick(k as Page)}
              className="flex flex-col gap-4"
            >
              {listed.map((h) => (
                <div
                  key={h.id}
                  role="group"
                  aria-label={x.t(`settings.heading.${h.id}`)}
                  className="flex flex-col gap-0.5"
                >
                  <p aria-hidden className="px-2 pb-0.5 text-xs font-medium text-muted-foreground">
                    {x.t(`settings.heading.${h.id}`)}
                  </p>
                  {h.pages.map((k) => (
                    <SectionRow key={k} k={k} shown={q === "" && at === k} onPick={() => pick(k)} />
                  ))}
                </div>
              ))}
            </ListGrid>
          </div>
        )}
      >
        <TopRow className="@container/header flex h-12 shrink-0 items-center gap-2 border-b px-(--row-pad) text-sm [--row-pad:1rem]">
          {/* Where room runs short, "Settings" gives way first, and in a narrow header the
              trail is the section's own name alone. Narrow is counted in the header's words (em),
              so larger ones come to it sooner. */}
          <p className="flex min-w-0 flex-1 text-sm whitespace-nowrap">
            <span className="min-w-0 truncate text-muted-foreground @max-[32em]/header:hidden">
              {x.t("settings.title")}
            </span>
            <span
              className="mx-2 shrink-0 text-muted-foreground @max-[32em]/header:hidden"
              aria-hidden
            >
              /
            </span>
            <span className="max-w-full shrink-0 truncate font-medium">{where}</span>
          </p>
          <RestoreDevice after={() => body.current?.focus({ preventScroll: true })} />
        </TopRow>
        <div
          ref={body}
          tabIndex={-1}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto p-6 [--page-pad:1.5rem] outline-none"
        >
          <FindCtx.Provider value={q}>
            <div
              data-ground="stage"
              data-column="page"
              data-finding={q === "" ? undefined : true}
              className={cn(
                "mx-auto flex max-w-2xl flex-col gap-8",
                // With no row shown, the "nothing matches" line shows instead.
                q !== "" && "[&:not(:has([data-found]:not([hidden])))>[data-none]]:block",
              )}
            >
              {q !== "" ? (
                <p data-none className="hidden text-sm text-muted-foreground" role="status">
                  {x.t("settings.findNone", { find: q })}
                </p>
              ) : null}
              {q !== "" ? (
                <p data-closest className="hidden text-sm text-muted-foreground" role="status">
                  {x.t("choices.search.closest", { query: q })}
                </p>
              ) : null}
              <DefaultsProvider query={q} led={led} onLeave={() => setLed(undefined)}>
                <Ranked
                  q={q}
                  body={body}
                  pages={shown.map((k) => (
                    <SectionPart key={k} k={k} titled={q !== ""}>
                      <PageOf
                        k={k}
                        lines={marked}
                        from={from}
                        led={ledSite}
                        go={(to) => {
                          pick(to);
                          // The link pressed goes with its page.
                          body.current?.focus({ preventScroll: true });
                        }}
                      />
                    </SectionPart>
                  ))}
                />
              </DefaultsProvider>
              {q !== "" ? <SitesFound /> : null}
            </div>
          </FindCtx.Provider>
        </div>
      </ListPage>
    </div>
  );
}

/**
 * The pages, while finding in the order of what is typed: one it names, then
 * by their best row. The rows say how well each fits (components/find.tsx), so
 * it is read from them once they show, before the window is painted. It holds
 * the order itself, so a new one moves the pages and draws none again.
 */
function Ranked({
  q,
  body,
  pages,
}: {
  q: string;
  body: RefObject<HTMLElement | null>;
  pages: ReadonlyArray<ReactElement>;
}) {
  const [order, setOrder] = useState<ReadonlyArray<string>>([]);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the rows' scores change with any draw, and it sets only another order
  useLayoutEffect(() => {
    if (q === "") return;
    const best = new Map<string, number>();
    // Asking which of them a guess's rule hides would have the browser work out every style twice
    // a letter; a guess scores under the others, so only pages that don't show stand out of order.
    for (const row of body.current?.querySelectorAll<HTMLElement>("[data-found]:not([hidden])") ??
      []) {
      const part = row.closest<HTMLElement>("[data-section]");
      const page = part?.dataset["section"] ?? "";
      best.set(
        page,
        Math.max(best.get(page) ?? (part?.dataset["named"] ? NAMED : NONE), scoreOf(row)),
      );
    }
    const next = pages
      .map((p) => String(p.key))
      .toSorted((a, b) => (best.get(b) ?? NONE) - (best.get(a) ?? NONE));
    if (next.join() !== order.join()) setOrder(next);
  });
  const place = (p: ReactElement) => {
    const at = order.indexOf(String(p.key));
    return at < 0 ? order.length : at;
  };
  return q === "" ? pages : pages.toSorted((a, b) => place(a) - place(b));
}

/** What a page holds; `go` leads to another page. */
function PageOf({
  k,
  lines,
  from,
  led,
  go,
}: {
  k: Page;
  led: LedSite;
  lines: At["lines"];
  from: At["from"];
  go: (k: Page) => void;
}) {
  if (isTorrentPage(k)) return <TorrentSettings page={k} />;
  switch (k) {
    case "appearance":
      return <Appearance titles={<SettingRow k="title_language" />} />;
    case "sidebar":
      return <SidebarPage />;
    case "computer":
      return <Computer />;
    case "library":
      return <LibrarySettings />;
    case "explore":
      return <ExploreSettings />;
    case "ai":
      return <Ai />;
    case "voice":
      return <Voice />;
    case "downloads":
      return <Downloads go={go} />;
    case "links":
      return <LinksPage lines={lines} from={from} />;
    case "speed":
      return <Speed go={go} />;
    case "limits":
      return <SiteLimitsPage led={led} />;
    case "converting":
      return <Converting />;
    case "network":
      return <Network />;
    case "pinned":
    case "video":
    case "subtitles":
    case "lists":
    case "extras":
      return <DefaultsPage k={k} />;
    case "updates":
      return <Updates />;
    case "logs":
      return <Logs open={() => go("logs")} />;
    case "about":
      return <About />;
  }
}

/**
 * While finding, Sites' sign-in options, which live on Sites rather than on
 * a page here, under Sites' name; hidden with no match.
 */
function SitesFound() {
  const x = useText();
  const title = `${x.t("signIns.title")} › ${x.t("signIns.sourcesTitle")}`;
  return (
    <div className={cn("flex flex-col gap-8", hideWhenEmpty)}>
      <h2 className="px-1 text-sm font-medium text-muted-foreground">{title}</h2>
      <FindScope title={title}>
        <SignInOptions />
      </FindScope>
    </div>
  );
}

/** A page in Settings' list, shown beside it when picked; a long name wraps. */
function SectionRow({ k, shown, onPick }: { k: Page; shown: boolean; onPick: () => void }) {
  const x = useText();
  const Icon = icons[k];
  return (
    <Button
      variant="ghost"
      {...useListRow(k, shown)}
      onClick={onPick}
      className={cn(
        "h-auto min-h-8 w-full items-start justify-start gap-2 rounded-md px-2 py-1.5 text-start font-normal whitespace-normal",
        shown && "bg-muted font-medium text-primary hover:text-primary",
      )}
    >
      {/* On the middle of the name's first line. */}
      <span className="flex h-[1lh] shrink-0 items-center">
        <Icon aria-hidden />
      </span>
      <span className="min-w-0">{x.t(`settings.section.${k}`)}</span>
      {k === "voice" ? (
        <span className="ms-auto flex h-[1lh] shrink-0 items-center text-muted-foreground">
          <Rocket role="img" aria-label={x.t("nav.coming")} className="size-3.5" />
        </span>
      ) : null}
    </Button>
  );
}

/**
 * Puts every one of this device's preferences the user set back to what
 * Arroxy ships, once the user confirms the list it names; there to find
 * always, and disabled while none is set. The settings every device shares
 * stay. `after`: where focus goes once it is done.
 */
function RestoreDevice({ after }: { after: () => void }) {
  const x = useText();
  const [open, setOpen] = useState(false);
  const { names, restore } = useRestorable();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* In a narrow header, the icon alone, its name in its hint. */}
      <Hinted
        hint={x.t("settings.restoreDevice")}
        render={
          <PopoverTrigger
            render={
              <Button
                size="sm"
                variant="outline"
                disabled={names.length === 0}
                aria-label={x.t("settings.restoreDevice")}
              />
            }
          />
        }
      >
        <RotateCcw aria-hidden />
        <span className="hidden @min-[36.57em]/header:inline">{x.t("settings.restoreDevice")}</span>
      </Hinted>
      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{x.t("settings.restoreDeviceTitle")}</PopoverTitle>
          <PopoverDescription>
            {x.t("settings.restoreDeviceHint", {
              names: x.lists({ type: "conjunction" }).format(names),
            })}
          </PopoverDescription>
        </PopoverHeader>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
            {x.t("common.cancel")}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              restore();
              setOpen(false);
              after();
            }}
          >
            {x.t("settings.restore")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One page's groups; while finding, under the page's name, and hidden with no match. */
function SectionPart({ k, titled, children }: { k: Page; titled: boolean; children: ReactNode }) {
  const x = useText();
  const title = pageName(x, k);
  const named = useTitleFits(title) !== undefined;
  return (
    <div
      data-section={k}
      data-named={named || undefined}
      className={cn("flex flex-col gap-8", titled && hideWhenEmpty)}
    >
      {titled ? <h2 className="px-1 text-sm font-medium text-muted-foreground">{title}</h2> : null}
      <FindScope title={title}>{children}</FindScope>
    </div>
  );
}

/** What Explore opens with; a window with no Explore of its own, as in a browser, has none of it. */
function ExploreSettings() {
  const s = useStore();
  const x = useText();
  const engine = x.pref("searchEngine");
  const reset = usePrefReset("searchEngine");
  const sideReset = usePrefReset("downloadsSide");
  const positionReset = usePrefReset("downloadsPosition");
  if (!s.explore)
    return <p className="text-sm text-muted-foreground">{x.t("settings.desktopOnlyExplore")}</p>;
  const sides = {
    right: x.t("settings.downloadsPanel.right"),
    left: x.t("settings.downloadsPanel.left"),
  };
  const positions = {
    beside: x.t("settings.downloadsPanel.beside"),
    over: x.t("settings.downloadsPanel.over"),
  };
  return (
    <>
      <Group title={x.t("nav.explore")}>
        <Row
          label={engine}
          reset={reset}
          values={Object.keys(engines).map((e) => x.t(`settings.engine.${e}`))}
          also={x.t("settings.also.searchEngine")}
        >
          <Select
            value={s.prefs.searchEngine}
            onValueChange={(v) => s.setPrefs({ searchEngine: v as string })}
            items={Object.keys(engines).map((e) => ({
              value: e,
              label: x.t(`settings.engine.${e}`),
            }))}
          >
            <SelectTrigger size="sm" className="min-w-44" aria-label={engine}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.keys(engines).map((e) => (
                <SelectItem key={e} value={e}>
                  {x.t(`settings.engine.${e}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <SettingRow k="related_videos" />
      </Group>
      <Group title={x.t("settings.downloadsPanel.title")}>
        <Row
          label={x.t("settings.downloadsPanel.side")}
          reset={sideReset}
          values={Object.values(sides)}
          also={x.t("settings.also.downloadsSide")}
        >
          <Select
            value={s.prefs.downloadsSide}
            onValueChange={(v) => s.setPrefs({ downloadsSide: v as "right" | "left" })}
            items={Object.entries(sides).map(([value, label]) => ({ value, label }))}
          >
            <SelectTrigger
              size="sm"
              className="min-w-44"
              aria-label={x.t("settings.downloadsPanel.side")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(sides).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
        <Row
          label={x.t("settings.downloadsPanel.position")}
          reset={positionReset}
          values={Object.values(positions)}
          also={x.t("settings.also.downloadsPosition")}
        >
          <Select
            value={s.prefs.downloadsPosition}
            onValueChange={(v) => s.setPrefs({ downloadsPosition: v as "beside" | "over" })}
            items={Object.entries(positions).map(([value, label]) => ({ value, label }))}
          >
            <SelectTrigger
              size="sm"
              className="min-w-44"
              aria-label={x.t("settings.downloadsPanel.position")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(positions).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>
      </Group>
    </>
  );
}

/** Where the Library plays, then where it looks for moved files. */
function LibrarySettings() {
  const x = useText();
  return (
    <>
      <Group title={x.t("playing.heading")}>
        <SettingRow k="play_in" />
      </Group>
      <LibrarySection />
    </>
  );
}

/** What makes texts and answers: the person's AIs, then the models on this computer, then what both follow. */
function Ai() {
  const x = useText();
  return (
    <>
      {useOff()?.has("ai_sources") === false ? <AiSources /> : null}
      <Models />
      <AnswerSettings />
      <AiLater />
      {/* A core without it has no row, and then no heading. */}
      <div className={hideWhenEmpty}>
        <Group title={x.t("settings.notesGroup")}>
          <SettingRow k="notes_folder" />
        </Group>
      </div>
    </>
  );
}

/** Typing by voice, in the place it will have: locked, with what it will do and its vote. */
function Voice() {
  const x = useText();
  const name = x.t("coming.typeByVoice.name");
  return (
    <Group title={x.t("coming.typeByVoice.heading")}>
      <Row label={name} hint={x.t("coming.typeByVoice.body")} icon={<Mic aria-hidden />}>
        <ComingHere id="typeByVoice">
          <Switch checked={false} aria-label={name} />
        </ComingHere>
      </Row>
    </Group>
  );
}

/** What the desktop app does on its own computer, of which a browser has only the questions this device asks. */
function Computer() {
  const s = useStore();
  const x = useText();
  const go = useGo();
  const tips = (
    <Group title={x.t("settings.tips")}>
      <SettingRow k="show_tips" />
      <Row label={x.t("nav.canDo")} hint={x.t("settings.canDoHint")}>
        <Button size="sm" variant="outline" onClick={() => go("canDo")}>
          {x.t("settings.canDoOpen")}
        </Button>
      </Row>
    </Group>
  );
  return s.shell ? (
    <ThisComputer shell={s.shell} tips={tips}>
      <LoginRow shell={s.shell} />
      <AppMenuRow />
    </ThisComputer>
  ) : (
    <>
      {tips}
      <Questions />
      <p className="text-sm text-muted-foreground">{x.t("settings.desktopOnlyComputer")}</p>
    </>
  );
}

/**
 * Show in the app menu, only where Arroxy adds its own entry (an
 * AppImage's): a package or an installer adds one, so elsewhere the row
 * would be a switch that only says why it does nothing.
 */
function AppMenuRow() {
  const s = useStore();
  const r = s.settings.find((q) => q.ref.key === "app_menu_entry");
  return r?.unsupported !== undefined ? null : <SettingRow k="app_menu_entry" />;
}

// The pages people look for on Downloads, where 1.2.0 had what they hold.
const formerlyHere = ["links", "video", "subtitles", "extras"] as const;

/**
 * Where files go: the user's own folder and names, with a note when the
 * profile for everything else saves to a folder of its own.
 */
function Downloads({ go }: { go: (k: Page) => void }) {
  const s = useStore();
  const x = useText();
  const finding = useFind() !== "";
  const active = activeProfileOf(s.profiles, s.prefs.activeProfile);
  const value = useValueText();
  // Where new downloads go, as the core's plan of the profile in use, or of
  // your defaults, says (an edit that changes nothing, over the library
  // type's sample offer): the profile's library type and your defaults for it
  // included. The picker's button says it as the paste bar's does, never from
  // the profile's stored choice, which a type's folder isn't in.
  const layer = active ?? s.defaults;
  const first = usePlan(
    {
      of: {
        _tag: "edit",
        batch: [{ ref: layer.ref, patch: { choices: {} }, revision: layer.revision }],
      },
    } as PlanPayload,
    undefined,
    JSON.stringify(layer.ref),
  )?.planned[0];
  const folder = first?.folder?.path;
  // A usual folder in the window's words; a path reads left to right inside
  // a right-to-left sentence, isolated by U+2066 and U+2069.
  const resolved = first?.choices["folder"]?.value;
  const place = typeof resolved === "string" && isPlace(resolved) ? resolved : undefined;
  const profileFolder =
    folder === undefined
      ? undefined
      : place
        ? value("folder", place)
        : `\u2066${x.name.homeShort(folder)}\u2069`;
  return (
    <>
      {finding ? null : (
        <p className="px-1 text-sm text-muted-foreground">
          {x.t("settings.elsewhere")}{" "}
          {formerlyHere.map((k, i) => (
            <Fragment key={k}>
              {i ? " · " : null}
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0 underline decoration-primary/50"
                onClick={() => go(k)}
              >
                {x.t(`settings.section.${k}`)}
              </Button>
            </Fragment>
          ))}
        </p>
      )}
      <div className={cn("flex flex-col gap-2", finding && hideWhenEmpty)}>
        <Defaults page="downloads" only="where" />
        {!finding && active && profileFolder && active.spec.choices?.["folder"] !== undefined ? (
          <p className="px-1 text-xs text-muted-foreground">
            {x.t("settings.profileFolder", {
              profile: profileName(x.t, active),
              folder: profileFolder,
            })}
          </p>
        ) : null}
        {!finding && s.defaults.spec.choices?.["folder"] === undefined ? (
          <p className="px-1 text-xs text-muted-foreground">{x.t("settings.typeFolders")}</p>
        ) : null}
      </div>
      <Group title={x.t("settings.otherFiles")}>
        <FileFolderRow />
      </Group>
      <Defaults page="downloads" only="again" legend={false} />
      <Group title={x.t("settings.downloadList")}>
        <SettingRow k="remove_done" />
        <SettingRow k="give_up_after" />
      </Group>
      <Others />
    </>
  );
}

/** A page of the user's defaults alone, which says first what they are. */
function DefaultsPage({ k }: { k: Page }) {
  const x = useText();
  return (
    <>
      {useFind() === "" ? (
        <div className="-mb-4 flex flex-col gap-1 px-1 text-sm text-muted-foreground">
          <p>{x.t("settings.defaultsHint")}</p>
          {k === "pinned" ? <p>{x.t("settings.pinnedHint")}</p> : null}
        </div>
      ) : null}
      {k === "pinned" ? <PinnedDefaults /> : <Defaults page={k} />}
    </>
  );
}

/** How fast downloads go, and how much goes on at once. */
function Speed({ go }: { go: (k: Page) => void }) {
  const x = useText();
  const finding = useFind() !== "";
  return (
    <>
      <Group title={x.t("settings.speed")}>
        <SettingRow k="speed_limit" />
        <SettingRow k="slots.network" />
        {finding ? null : (
          <Row label={x.t("settings.limits.each")} hint={x.t("settings.limits.eachHint")}>
            <Button size="sm" variant="outline" onClick={() => go("limits")}>
              {x.t("settings.section.limits")}
            </Button>
          </Row>
        )}
      </Group>
      <Group title={x.t("settings.advanced")}>
        <SettingRow k="connections" />
        <SettingRow k="slots.probe" />
        <SettingRow k="load_limit" />
      </Group>
    </>
  );
}

/**
 * Where a file a link leads straight to goes, such as a disk image or an app:
 * the folder of your defaults for files, which a profile made for something
 * else never changes.
 */
function FileFolderRow() {
  const s = useStore();
  const x = useText();
  const edit = useEdit();
  const own = s.fileDefaults;
  const planned = usePlan(
    {
      of: {
        _tag: "edit",
        batch: [{ ref: own.ref, patch: { choices: { folder: null } }, revision: own.revision }],
      },
    } as PlanPayload,
    undefined,
    "fileFolder",
  )?.planned[0];
  const beneath = planned?.choices["folder"]?.value;
  const set = own.spec.choices?.["folder"];
  const save = (folder: string | null) =>
    void edit([
      { ref: own.ref, patch: { choices: { folder } }, revision: own.revision } as EditItem,
    ]);
  const name = x.t("settings.fileFolder");
  const hint = useId();
  return (
    <Row
      label={name}
      hint={<span id={hint}>{x.t("settings.fileFolderHint")}</span>}
      also={`${x.t("settings.fileFolderHint")} ${x.t("settings.also.fileFolder")}`}
      reset={
        set === undefined
          ? undefined
          : { label: x.t("settings.reset", { name }), onReset: () => save(null) }
      }
    >
      <FolderField
        label={name}
        describedBy={hint}
        className="w-56"
        value={typeof set === "string" ? set : undefined}
        inherited={typeof beneath === "string" ? beneath : undefined}
        onChange={save}
      />
    </Row>
  );
}

/**
 * Converting video: whether the graphics card may convert, with what
 * Arroxy's test found on this computer, the slots conversions take, and
 * what each Conversion quality and speed word means on each encoder the
 * core lists, the processor's first.
 */
function Converting() {
  const s = useStore();
  const x = useText();
  const rows = s.queue.encoders ?? [];
  const cards = rows.filter((r) => r.on === "gpu");
  const encoder = s.settings.find((r) => r.ref.key === "encoder");
  const found = cards.length
    ? cards
        .map((r) =>
          x.t("settings.encoders.tested", {
            encoder: encoderName(x, r.encoder),
            test: x.t(codeKey("value", `EncoderTest.${r.test}`), { defaultValue: r.test }),
          }),
        )
        .join(" ")
    : x.t("settings.encoders.noCard");
  return (
    <>
      <Group title={x.t("settings.converting")}>
        <SettingRow
          k="encoder"
          hint={
            <>
              <span className="block">{x.t("code.setting.encoderHint")}</span>
              {rows.length ? <span className="block">{found}</span> : null}
            </>
          }
        />
        <SettingRow k="slots.cpu" />
        {/* The processor alone converts. */}
        {encoder && settingValue(encoder) === "cpu" ? null : <SettingRow k="slots.gpu" />}
      </Group>
      {rows.length ? <EncoderWords rows={rows} scale="quality" /> : null}
      {rows.some((r) => r.speed) ? (
        <EncoderWords rows={rows.filter((r) => r.speed)} scale="speed" />
      ) : null}
    </>
  );
}

type EncoderRow = NonNullable<ReturnType<typeof useStore>["queue"]["encoders"]>[number];
const encoderName = (x: ReturnType<typeof useText>, encoder: string) =>
  x.t(codeKey("value", `EncoderId.${encoder}`), { defaultValue: encoder });
// Each scale's words, in the order the table shows them.
const scaleWords = {
  quality: ["higher", "auto", "smaller"],
  speed: ["faster", "auto", "slower"],
} as const;
type Numbers = { readonly [word: string]: number | string };
type OwnRow = { readonly encoder: string; readonly quality?: Numbers; readonly speed?: Numbers };

/**
 * One table of the `encoders` setting: per encoder, its number (`quality`)
 * or preset (`speed`) for each word, Arroxy's as a field's placeholder and
 * the user's own as its value, with the row's Test again and Restore as the
 * queue offers them. A field left empty takes Arroxy's again.
 */
function EncoderWords({
  rows,
  scale,
}: {
  rows: ReadonlyArray<EncoderRow>;
  scale: "quality" | "speed";
}) {
  const s = useStore();
  const x = useText();
  const act = useAct();
  const actionText = useActionText();
  const [why, setWhy] = useState<Unsaved>();
  const [refused, setRefused] = useState<string>();
  const r = s.settings.find((q) => q.ref.key === "encoders");
  if (!r) return null;
  const own = ((r.spec as { value?: unknown }).value ?? []) as ReadonlyArray<OwnRow>;
  const words = scaleWords[scale];
  const heading = (w: string) => x.t(`code.choice.convert.${scale}.${w}`, { defaultValue: w });
  // The whole table with one word of one encoder changed; a scale, or a row, left empty is dropped.
  const write = (encoder: string, word: string, v: number | string | undefined) => {
    const was = own.find((n) => n.encoder === encoder);
    const { [word]: _was, ...kept } = was?.[scale] ?? {};
    const scaled: Numbers = v === undefined ? kept : { ...kept, [word]: v };
    const { [scale]: _old, ...rest } = was ?? { encoder };
    const row: OwnRow = Object.keys(scaled).length ? { ...rest, [scale]: scaled } : rest;
    const next = [
      ...own.filter((n) => n.encoder !== encoder),
      ...(row.quality || row.speed ? [row] : []),
    ];
    setWhy(undefined);
    void unsaved(
      s.edit([
        {
          ref: r.ref,
          patch: { value: next.length ? next : null },
          revision: r.revision,
        } as never,
      ]),
    ).then(setWhy);
  };
  const restoreAll = scale === "quality" ? r.actions.find((a) => a.code === "unset") : undefined;
  const whyId = why ? `encoders-${scale}-unsaved` : undefined;
  return (
    <Group title={x.t(`settings.encoders.${scale}`)} hint={x.t(`settings.encoders.${scale}Hint`)}>
      {/* The columns' words over the fields, where a row is wide enough to keep them in line. */}
      <div
        aria-hidden
        className="flex items-center gap-x-6 px-4 pt-3 text-xs text-muted-foreground max-sm:hidden"
      >
        <span className="min-w-0 flex-1 basis-56">{x.t("settings.encoders.encoder")}</span>
        <span className="flex gap-2">
          {words.map((w) => (
            <span key={w} className="w-[calc(6rem*var(--words))] text-center">
              {heading(w)}
            </span>
          ))}
        </span>
      </div>
      {rows.map((e) => {
        const name = encoderName(x, e.encoder);
        const arroxy: Numbers = e[scale] ?? {};
        const mine = own.find((n) => n.encoder === e.encoder)?.[scale];
        const offered = s.queue.actions.filter(
          (a) =>
            (a.code === "restore_encoder" || (scale === "quality" && a.code === "test_encoder")) &&
            (a.params as { encoder?: string } | undefined)?.encoder === e.encoder,
        );
        const bad = refused?.startsWith(`${scale}-${e.encoder}-`) ? refused : undefined;
        return (
          <Row
            key={e.encoder}
            label={name}
            also={x.t("settings.also.encoders")}
            hint={
              scale === "quality" || offered.length ? (
                <>
                  {scale === "quality" ? (
                    <span className="block">
                      {x.t(
                        e.higherIsBetter
                          ? "settings.encoders.higherBetter"
                          : "settings.encoders.lowerBetter",
                      )}
                    </span>
                  ) : null}
                  {offered.length ? (
                    <span className="mt-1.5 flex flex-wrap gap-2">
                      {offered.map((a) => (
                        <Button
                          key={a.code}
                          size="xs"
                          variant="outline"
                          onClick={() => void act(a)}
                        >
                          {actionText(a)}
                        </Button>
                      ))}
                    </span>
                  ) : null}
                </>
              ) : null
            }
          >
            <span className="flex items-center gap-2 *:w-[calc(6rem*var(--words))]">
              {words.map((w) => {
                const id = `${scale}-${e.encoder}-${w}`;
                return (
                  <SavedInput
                    key={w}
                    className="h-8 w-24"
                    inputMode={scale === "quality" ? "decimal" : "text"}
                    dir="ltr"
                    aria-label={x.t("settings.encoders.field", { encoder: name, word: heading(w) })}
                    aria-invalid={bad === id || undefined}
                    aria-describedby={bad === id ? `${id}-refused` : whyId}
                    shown={mine?.[w] === undefined ? "" : String(mine[w])}
                    placeholder={arroxy[w] === undefined ? "" : String(arroxy[w])}
                    save={(text) => {
                      const typed = text.trim();
                      const n = scale === "speed" ? undefined : numberTyped(typed, []);
                      setRefused(n === undefined || n.ok ? undefined : id);
                      if (String(mine?.[w] ?? "") === typed) return;
                      if (n === undefined) write(e.encoder, w, typed || undefined);
                      else if (n.ok) write(e.encoder, w, n.value);
                    }}
                  />
                );
              })}
            </span>
            {bad ? (
              <span id={`${bad}-refused`} className="basis-full text-xs text-destructive">
                {x.t("settings.notANumber")}
              </span>
            ) : null}
          </Row>
        );
      })}
      {why || restoreAll ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          {why ? <UnsavedLine why={why} id={whyId} /> : null}
          {restoreAll ? (
            <Button variant="outline" size="sm" onClick={() => void act(restoreAll)}>
              {x.t("settings.encoders.restoreAll")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Group>
  );
}

function Network() {
  const x = useText();
  return (
    <>
      <Group title={x.t("settings.connection")} hint={x.t("settings.connectionHint")}>
        <SettingRow k="route" />
      </Group>
      <Defaults page="network" />
    </>
  );
}

function Updates() {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const line = useUpdateLine();
  const q = s.queue;
  const u = useUpdate();
  // The running version's release notes, also once What's new's line is dismissed.
  const notes = q.actions.find((a) => a.code === "release_notes");
  // Opening the page asks whether a newer version is out: the core looks at
  // once unless it just did, and the row says when it last looked.
  useEffect(() => {
    const look = s.queue.actions.find((a) => a.code === "look_for_update");
    if (look) s.send(look, [], { quiet: true }).catch(() => {});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each opening
  }, []);
  return (
    <>
      <Group title={x.t("app.name")}>
        <Row
          also={x.t("settings.also.version")}
          label={x.t("settings.version", { version: q.daemon.app })}
          hint={
            <>
              {q.portable === true ? (
                // Also while nothing new is out, so nobody waits for an update that never comes.
                <span className="block text-foreground">{x.t("settings.update.portable")}</span>
              ) : null}
              {u ? (
                <>
                  <span className="block">{line(u)}</span>
                  <UpdateDetails />
                  {u.failure ? (
                    // It stays here once dismissed, and the row's button tries again.
                    <NoticeLine
                      n={{ ...u.failure, actions: [] }}
                      className="mt-1 text-xs text-foreground"
                    />
                  ) : null}
                </>
              ) : q.updateCheck !== undefined ? (
                <>
                  <span className="block">
                    {x.t(codeKey("value", `UpdateCheck.${q.updateCheck}`), { defaultValue: "" })}
                  </span>
                  {q.updateCheck === "current" && q.updateLookedAt !== undefined ? (
                    <span className="block">
                      {x.t("settings.update.checked", { time: x.time(q.updateLookedAt) })}
                    </span>
                  ) : null}
                </>
              ) : null}
            </>
          }
        >
          <span className="flex flex-wrap gap-2">
            {u ? <UpdateButtons u={u} all /> : null}
            {notes ? (
              <Button size="sm" variant="outline" onClick={() => void act(notes)}>
                {label(notes)}
              </Button>
            ) : null}
          </span>
        </Row>
        <OfferedRow />
      </Group>
      <Tools />
    </>
  );
}

/** The app itself and its links, and what it sends about its use. */
function About() {
  const s = useStore();
  const x = useText();
  const runsOn = useRunsOn(s.shell);
  const goBack = useGoBackPane();
  const terms = useTermsPoints();
  // Only an install made over old Arroxy offers the way back to it.
  const [upgraded, setUpgraded] = useState(false);
  useEffect(() => {
    let shown = true;
    s.goBack().then(
      (r) => shown && setUpgraded(r !== undefined),
      () => {},
    );
    return () => void (shown = false);
    // The store's identity changes with every record it holds, and an install
    // made over old Arroxy stays one while the window lives.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- read once on opening
  }, []);
  const links = [
    { k: "github", icon: <GitHubMark /> },
    { k: "website", icon: <Globe aria-hidden /> },
    { k: "discord", icon: <DiscordMark /> },
    { k: "telegram", icon: <TelegramMark /> },
    { k: "donate", icon: <Heart aria-hidden /> },
  ] as const;
  return (
    <>
      <Group title={x.t("settings.about")}>
        <Row
          icon={<AppMark />}
          label={x.t("settings.aboutVersion", { version: s.queue.daemon.app })}
          hint={runsOn ? x.t("settings.runsOn", runsOn) : null}
        />
        {upgraded ? (
          <Row
            icon={<Undo2 aria-hidden />}
            label={x.t("goBack.row")}
            hint={x.t("goBack.rowHint")}
            also={x.t("settings.also.goBack")}
          >
            <Button size="sm" variant="outline" onClick={goBack.show}>
              {x.t("goBack.open")}
            </Button>
          </Row>
        ) : null}
        {/* Links with the outlined button's look, so they work in a browser too and stay links; Share waits for the site to name its page. */}
        {links.map(({ k, icon }) => (
          <Row key={k} icon={icon} label={x.t(`settings.aboutLink.${k}`)}>
            <a
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "focus-visible:ring-3",
              )}
              href={APP_LINKS[k]}
              target="_blank"
              rel="noopener noreferrer"
            >
              {x.t("settings.aboutOpen")}
            </a>
          </Row>
        ))}
      </Group>
      <Group title={x.t("settings.privacy")}>
        <SettingRow k="usage_reports" />
      </Group>
      <Group title={x.t("settings.terms")}>
        {terms.map(({ id, icon, title, text }) => (
          <Row key={id} icon={icon} label={title} hint={text} also={x.t("settings.also.terms")} />
        ))}
        <Row icon={<GitHubMark />} label={termsText(x.t, "full")}>
          <a
            className={cn(
              buttonVariants({ variant: "outline", size: "sm" }),
              "focus-visible:ring-3",
            )}
            href={APP_LINKS.terms}
            target="_blank"
            rel="noopener noreferrer"
          >
            {x.t("settings.aboutOpen")}
          </a>
        </Row>
      </Group>
      <Group title={x.t("settings.resetTitle")}>
        <Reset />
      </Group>
    </>
  );
}

/** In the desktop app, the Electron, Chromium and Node it runs on, once its shell says. */
function useRunsOn(shell: Shell | undefined) {
  const [v, setV] = useState<{ electron: string; chrome: string; node: string }>();
  useEffect(() => {
    let shown = true;
    shell?.versions().then(
      ({ electron, chrome, node }) => shown && setV({ electron, chrome, node }),
      () => {},
    );
    return () => void (shown = false);
  }, [shell]);
  return v;
}

// Settings a newer core serves that this window doesn't place.
function Others() {
  const s = useStore();
  const x = useText();
  // A tool's own file is its row's, under Tools.
  const others = s.settings.filter(
    (r) =>
      !placed.has(r.ref.key) &&
      !r.ref.key.startsWith("tools.") &&
      !r.ref.key.startsWith("site_key."),
  );
  return others.length ? (
    <Group title={x.t("settings.other")}>
      {others.map((r) => (
        <SettingRow key={r.ref.key} k={r.ref.key} />
      ))}
    </Group>
  ) : null;
}

/** A setting's value as the core resolves it: the user's, else Arroxy's shipped one. */
export const settingValue = (r: { readonly spec: unknown; readonly shipped?: unknown }): unknown =>
  (r.spec as { value?: unknown }).value ?? r.shipped;

/**
 * One core setting: its control, who manages it or that it isn't built yet,
 * and its record's actions, such as Reset. `control` replaces the control
 * this window would pick, as for a list of modes; it is given the record's
 * actions, and `controls` names the codes it shows itself, which the row
 * then leaves out of its buttons.
 */
export function SettingRow({
  k,
  label,
  icon,
  hint,
  control,
  controls,
  via,
}: {
  k: string;
  label?: ReactNode;
  /** A mark before the name, for a row among others that have one. */
  icon?: ReactNode;
  /** In place of the setting's hint in the window's words, such as one that says what the core found. */
  hint?: ReactNode;
  controls?: (code: string) => boolean;
  /** What stands between each change of it, its reset too, and its `write`, such as a question; answers as that does. */
  via?: (value: unknown, write: () => Promise<Unsaved | undefined>) => Promise<Unsaved | undefined>;
  /** `set` settles true once the core saved the value; `latest`: over whatever the record holds by then. */
  control?: (
    set: (v: unknown, o?: { readonly latest?: boolean }) => Promise<boolean>,
    value: unknown,
    disabled: boolean,
    actions: ReadonlyArray<Action>,
  ) => ReactNode;
}) {
  const s = useStore();
  const x = useText();
  const act = useAct();
  const actionText = useActionText();
  const pick = usePick();
  const [why, setWhy] = useState<Unsaved>();
  const r = s.settings.find((q) => q.ref.key === k);
  // A setting of a feature this core doesn't ship has no row: the core says so.
  if (!r || r.notBuilt !== undefined) return null;
  const value = settingValue(r);
  // One the app can't apply here says why, and only turns off.
  const fixed = r.managedBy !== undefined || (r.unsupported !== undefined && value !== true);
  const name = x.t(`code.setting.${k}`, { defaultValue: r.message });
  // Settles with why the core didn't save `v`. `latest`: the user's own
  // choice over whatever the record holds by then, such as a file picked in
  // a dialog opened before a write landed, or a switch pressed again.
  const write = (v: unknown, o?: { readonly latest?: boolean }) =>
    unsaved(
      s.edit([
        {
          ref: r.ref,
          patch: { value: v ?? null },
          ...(o?.latest ? {} : { revision: r.revision }),
        } as never,
      ]),
    );
  // A refusal, or a call that fails, says why under the row until the next change.
  const save = async (v: unknown, o?: { readonly latest?: boolean }) => {
    setWhy(undefined);
    const no = await (via ? via(v, () => write(v, o)) : write(v, o));
    setWhy(no);
    return no;
  };
  const set = async (v: unknown, o?: { readonly latest?: boolean }) =>
    (await save(v, o)) === undefined;
  // A path picked in the app's chooser says why under the row too; a typed
  // one, in its dialog, which stays open for another.
  const choose = (need: "file" | "folder", title: string, at: string | undefined) => {
    setWhy(undefined);
    void pick(need, title, {
      ...(at === undefined ? {} : { at }),
      use: async (file) => {
        const no = await write(file, { latest: true });
        return no ? { unsaved: no } : { done: file };
      },
    }).then((used) => used && "unsaved" in used && setWhy(used.unsaved));
  };
  const unset = r.actions.find((a) => a.code === "unset");
  const whyId = why ? `${k}-unsaved` : undefined;
  return (
    <Row
      label={label ?? name}
      icon={icon}
      values={valuesOf(x, r)}
      also={`${settingHintText(x.t, r) ?? ""} ${x.t(`settings.also.${k}`, { defaultValue: "" })}`}
      reset={
        unset && {
          label: x.t("settings.reset", { name }),
          // Over what a field pressed away from has just saved.
          onReset: () => void save(undefined, { latest: true }),
        }
      }
      hint={
        r.unsupported
          ? x.t(codeKey("value", `SettingUnsupported.${r.unsupported}`), {
              defaultValue: r.unsupported,
            })
          : r.managedBy
            ? x.t("settings.managed", { owner: r.managedBy })
            : (hint ?? settingHintText(x.t, r) ?? null)
      }
    >
      <span className="flex flex-wrap items-center gap-2">
        {control ? (
          control(set, value, fixed, r.actions)
        ) : (
          <Control
            r={r}
            name={name}
            disabled={fixed}
            set={set}
            press={(on) => save(on, { latest: true })}
            choose={choose}
            unsaved={whyId}
          />
        )}
        {r.actions.map((a) =>
          a.code === "unset" || controls?.(a.code) ? null : (
            <Button key={a.code} size="xs" variant="outline" onClick={() => void act(a)}>
              {actionText(a)}
            </Button>
          ),
        )}
      </span>
      {why ? <UnsavedLine why={why} id={whyId} /> : null}
    </Row>
  );
}

/**
 * Start at login, for a window that may be the app's own: its hint promises
 * the download shortcut from the start only while the shell holds its keys.
 * It leaves the shortcut out in any other state, and in a window with no
 * shell, which can't hold one, but keeps its text while the shell hasn't
 * answered, and `off` while the shortcut is on, so it doesn't flick at start.
 * Where the desktop has no tray to wait in, it says the window opens.
 * Switched off in the system comes before all of these, since a login then
 * doesn't start Arroxy at all.
 */
export function LoginRow({ shell, icon }: { shell: Shell | undefined; icon?: ReactNode }) {
  const x = useText();
  return shell ? (
    <ShellLoginRow shell={shell} icon={icon} />
  ) : (
    <SettingRow k="start_at_login" icon={icon} hint={x.t("settings.loginHintNoShortcut")} />
  );
}

// Whether the person switched Arroxy off in the system while the setting is
// on (`login.switchedOff`), read again as they come back to the window.
function useLoginOff(shell: Shell) {
  const [off, setOff] = useState<LoginOff>();
  useEffect(() => {
    let shown = true;
    // Only the newest read counts: an older one may answer after it.
    let newest = 0;
    const read = () => {
      const mine = ++newest;
      void shell.login.switchedOff().then(
        (o) => shown && mine === newest && setOff(o),
        () => {},
      );
    };
    const stop = shell.login.on(read);
    read();
    window.addEventListener("focus", read);
    return () => {
      shown = false;
      stop();
      window.removeEventListener("focus", read);
    };
  }, [shell]);
  return off;
}

function ShellLoginRow({ shell, icon }: { shell: Shell; icon?: ReactNode }) {
  const x = useText();
  const { state: held, failed } = useHotkeyReading(shell);
  const noTray = useTray(shell) === false;
  const { prefs } = useStore();
  const off = useLoginOff(shell);
  // `off` while the preferences want the shortcut is the shell catching up
  // with them, as at start: the hint keeps what it says, so it doesn't flick.
  const notWorking =
    failed ||
    (held !== undefined && held._tag !== "registered" && (held._tag !== "off" || !prefs.hotkeyOn));
  return (
    <SettingRow
      k="start_at_login"
      icon={icon}
      hint={
        off !== undefined
          ? x.t(`settings.loginOff.${off}`)
          : noTray
            ? x.t("settings.loginHintNoTray")
            : notWorking
              ? x.t("settings.loginHintNoShortcut")
              : undefined
      }
    />
  );
}

// The values a setting's control offers in words, which a search finds it by.
const valuesOf = (
  x: ReturnType<typeof useText>,
  { ref: { key: k }, values }: Setting,
): ReadonlyArray<string> | undefined =>
  k === "encoder"
    ? encoderWays.map((g) => x.t(`code.choice.encoder.${g}`))
    : k === "route"
      ? (["system", "direct", "proxy"] as const).map((w) => x.t(`settings.${w}`))
      : k === "title_language"
        ? (values as ReadonlyArray<string> | undefined)?.map(x.name.language)
        : k in options
          ? options[k as keyof typeof options].map((v) => x.t(codeKey("choice", `${k}.${v}`)))
          : undefined;
const encoderWays = ["auto", "cpu"] as const;

// The kinds of the settings this window places, for one that ships unset.
const switches = new Set(["start_at_login", "app_menu_entry"]);
const speeds = new Set(["speed_limit", "torrents.down", "torrents.up"]);
const counts = new Set([
  "load_limit",
  "slots.network",
  "slots.probe",
  "slots.cpu",
  "slots.gpu",
  "slots.upload",
  "connections",
  "incoming_port",
  "torrents.downloading",
  "torrents.connections",
  "torrents.uploads",
  "torrents.connections_each",
  "torrents.uploads_each",
  "torrents.told_port",
]);
// Paths to a file or a folder on the core's computer: typed, or chosen in the app's dialog.
const paths: { readonly [k: string]: "file" | "folder" } = {
  cookies_file: "file",
  notes_folder: "folder",
};

function SwitchControl({
  on,
  revision,
  name,
  disabled,
  press,
}: {
  on: boolean;
  revision: string | undefined;
  name: string;
  disabled: boolean;
  press: (on: boolean) => Promise<Unsaved | undefined>;
}) {
  const p = usePress(on, revision, press);
  return (
    <Switch
      checked={p.shown}
      disabled={disabled}
      onCheckedChange={(c) => void p.press(c)}
      aria-label={name}
    />
  );
}

function Control({
  r,
  name,
  disabled,
  set,
  press,
  choose,
  unsaved,
}: {
  r: Setting;
  name: string;
  disabled: boolean;
  set: (v: unknown) => void;
  /** Saves the person's own choice, over whatever the record holds by then; settles with why the core didn't. */
  press: (v: unknown) => Promise<Unsaved | undefined>;
  /** Asks for a file or a folder on the core's computer, titled `title`, starting at `at`, and sets it. */
  choose: (need: "file" | "folder", title: string, at: string | undefined) => void;
  /** The id of the line saying why the core didn't save the last change, while it shows. */
  unsaved?: string | undefined;
}) {
  const x = useText();
  // What the user typed isn't a number this row takes: kept on screen with why.
  const [refused, setRefused] = useState(false);
  const own = (r.spec as { value?: unknown }).value;
  useEffect(() => setRefused(false), [own]);
  const value = own ?? r.shipped;
  const k = r.ref.key;
  // What the core says leaving it unset means, where no shipped value says it.
  const unsetWords =
    r.unset === undefined
      ? undefined
      : x.t(codeKey("value", `UnsetMeaning.${r.unset}`), { defaultValue: r.unset });
  const oneOf = k in options ? options[k as keyof typeof options] : undefined;
  if (oneOf !== undefined) {
    const word = (v: unknown) => x.t(codeKey("choice", `${k}.${String(v)}`));
    return (
      <Select value={String(value)} onValueChange={(v) => v !== null && set(v)} disabled={disabled}>
        <SelectTrigger size="sm" aria-label={name} className="min-w-44">
          <SelectValue>{word(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end" alignItemWithTrigger={false}>
          {oneOf.map((v) => (
            <SelectItem key={v} value={v}>
              {word(v)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (k === "encoder")
    return (
      <ToggleGroup
        value={value === undefined ? [] : [String(value)]}
        onValueChange={(v) => v[0] && set(v[0])}
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-label={name}
      >
        {encoderWays.map((g) => (
          <ToggleGroupItem key={g} value={g}>
            {x.t(`code.choice.encoder.${g}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    );
  if (k === "route")
    return (
      <RouteControl
        value={value}
        revision={r.revision}
        computer={r.computer}
        name={name}
        disabled={disabled}
        press={press}
      />
    );
  if (k === "title_language")
    return (
      <TitleLanguage
        value={value as string | undefined}
        codes={(r.values ?? []) as ReadonlyArray<string>}
        unset={unsetWords ?? ""}
        name={name}
        disabled={disabled}
        set={set}
      />
    );
  const placedHere = placed.has(k);
  if (typeof value === "boolean" || switches.has(k))
    return (
      <SwitchControl
        on={value === true}
        revision={r.revision}
        name={name}
        disabled={disabled}
        press={press}
      />
    );
  if (placedHere && speeds.has(k))
    return (
      <SpeedField
        value={own as number | undefined}
        placeholder={unsetWords}
        name={name}
        disabled={disabled}
        unsaved={unsaved}
        set={set}
      />
    );
  if (placedHere && counts.has(k))
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <SavedInput
          // As wide as what it shows, the placeholder's words as long as the language makes them, within its column.
          className="field-sizing-content h-8 w-auto max-w-full min-w-24"
          inputMode="decimal"
          disabled={disabled}
          aria-label={name}
          aria-invalid={refused || unsaved !== undefined || undefined}
          aria-describedby={refused ? `${k}-refused` : unsaved}
          shown={own === undefined ? "" : String(own)}
          placeholder={
            r.shipped === undefined
              ? unsetWords
              : // A port is a name, not an amount: 6881, never 6,881.
                k === "incoming_port"
                ? String(r.shipped)
                : x.number(r.shipped as number)
          }
          save={(typed) => {
            const n = numberTyped(typed, []);
            setRefused(!n.ok);
            if (n.ok) set(n.value === undefined ? undefined : Math.round(n.value));
          }}
        />
        {refused ? (
          <span id={`${k}-refused`} className="basis-full text-xs text-destructive">
            {x.t("settings.notANumber")}
          </span>
        ) : null}
      </span>
    );
  const need = paths[k];
  if (need !== undefined)
    return (
      <span className="flex flex-wrap items-center gap-2">
        <SavedInput
          className="h-8 w-64"
          dir="ltr"
          disabled={disabled}
          aria-label={name}
          aria-invalid={unsaved !== undefined || undefined}
          aria-describedby={unsaved}
          shown={typeof own === "string" ? own : ""}
          title={typeof own === "string" ? own : undefined}
          placeholder={unsetWords}
          save={(typed) => set(typed === "" ? undefined : typed)}
        />
        {/* A path on the core's computer, which the core checks once it is set. */}
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          aria-label={x.t("settings.chooseFileName", { name })}
          onClick={() =>
            choose(
              need,
              x.t("settings.chooseFileName", { name }),
              typeof own === "string" && own !== "" ? own : undefined,
            )
          }
        >
          {x.t("settings.chooseFile")}
        </Button>
      </span>
    );
  // A value whose kind this window doesn't know shows as it is; Reset still applies.
  return (
    <span className="text-sm text-muted-foreground" dir="ltr">
      {value === undefined ? unsetWords : JSON.stringify(value)}
    </span>
  );
}

/** The settings of a few values, each picked from a list. */
const options = {
  give_up_after: ["hour", "day", "week", "never"],
  play_in: ["arroxy", "player"],
  "torrents.proxy": ["arroxys", "none"],
  "torrents.transport": ["both", "tcp", "utp"],
  "torrents.encryption": ["preferred", "required", "disabled"],
} as const;

type Route = { readonly _tag: string; readonly url?: string };
const thisComputer: Route = { _tag: "system" };

// This computer's way out, directly, or through a proxy once its address is
// typed: the choice of Proxy alone writes nothing, so no download is sent to
// an empty address.  Following this computer, the core's `computer` says
// how it goes out now.
function RouteControl({
  value,
  revision,
  computer,
  name,
  disabled,
  press,
}: {
  value: unknown;
  revision: string | undefined;
  computer: Route | undefined;
  name: string;
  disabled: boolean;
  press: (v: Route) => Promise<Unsaved | undefined>;
}) {
  const x = useText();
  const held = (value ?? thisComputer) as Route;
  // Leaving the address by a press on another way sends both, one right after the other.
  const { shown: route, press: go } = usePress(held, revision, press);
  // The route held as Proxy was picked: it shows picked until another is, or the route changes.
  const [askedOn, setAskedOn] = useState<string>();
  const on = `${held._tag} ${held.url}`;
  if (askedOn !== undefined && askedOn !== on) setAskedOn(undefined);
  const picked = askedOn === on ? "proxy" : route._tag;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        value={[picked]}
        onValueChange={(v) => {
          if (!v[0]) return;
          setAskedOn(v[0] === "proxy" ? on : undefined);
          if (v[0] !== "proxy" && route._tag !== v[0]) void go({ _tag: v[0] });
        }}
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-label={name}
        // In a card too narrow for its three, their words wrap.
        className="max-w-full items-stretch *:h-auto *:min-h-7 *:min-w-0 *:shrink *:whitespace-normal"
      >
        <ToggleGroupItem value="system">{x.t("settings.system")}</ToggleGroupItem>
        <ToggleGroupItem value="direct">{x.t("settings.direct")}</ToggleGroupItem>
        <ToggleGroupItem value="proxy">{x.t("settings.proxy")}</ToggleGroupItem>
      </ToggleGroup>
      {picked === "proxy" ? (
        <SavedInput
          className="h-8 w-64"
          dir="ltr"
          placeholder="socks5://host:1080"
          aria-label={x.t("settings.proxyAddress")}
          shown={held.url ?? ""}
          disabled={disabled}
          save={(typed) => {
            const url = typed.trim();
            if (url && url !== route.url) void go({ _tag: "proxy", url });
          }}
        />
      ) : null}
      {picked === "system" && computer !== undefined ? (
        <span className="basis-full text-xs text-muted-foreground">
          {computer._tag === "proxy"
            ? x.t("settings.computerProxy", { address: computer.url })
            : computer._tag === "script"
              ? x.t("settings.computerScript")
              : x.t("settings.computerDirect")}
        </span>
      ) : null}
    </span>
  );
}

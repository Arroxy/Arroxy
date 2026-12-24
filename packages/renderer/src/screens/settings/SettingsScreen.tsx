// Settings: this device's preferences, the core's settings, the user's
// defaults, updates and tools, and help, laid out as DESIGN.md says
// ("Settings take T3 Code's settings layout"). A core setting reads its
// value, else what Arroxy ships, and writes through `edit`; Reset is its
// record's `unset`. A setting a newer core serves that this window doesn't
// place shows under Other, by its own message.
import { type ComponentProps, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { isPlace } from "@arroxy/contract/base";
import {
  ChevronDown,
  Compass,
  Download,
  Globe,
  Heart,
  Info,
  Library as LibraryIcon,
  type LucideIcon,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  Search,
  Undo2,
} from "lucide-react";
import { type SettingsAt, useGoBackPane } from "@/view/nav";
import { useUpdate } from "@/view/update";
import { FindCtx, FindScope, firstFound, hideWhenEmpty, useFind } from "@/components/find";
import { SignInOptions } from "@/screens/signins/SignInsScreen";
import { AppMark } from "@/components/app-mark";
import { DiscordMark, GitHubMark } from "@/components/brand-icons";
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
import { keysText } from "@/components/shortcut";
import { UpdateDetails } from "@/components/update-details";
import { keysOf, useCommand } from "@/commands/dispatch";
import {
  type Action,
  type EditItem,
  type Setting,
  type PlanPayload,
  type Shell,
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
import { reveal } from "@/screens/choices/openSections";
import { DefaultsEditors } from "@/screens/profiles/EditPane";
import { ProfileSwitcher } from "@/screens/profiles/ProfileSwitcher";
import { activeProfileOf, profileName } from "@/view/profile";
import { TopRow } from "@/view/topRow";
import { usePrefReset, useRestorable } from "./device";
import { Questions } from "./Questions";
import { ThisComputer, useHotkeyReading } from "./ThisComputer";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { codeKey, settingHintText } from "@arroxy/client/text";
import { Appearance } from "./Appearance";
import { Reset } from "./Reset";
import { Tools } from "./Tools";
import { LibrarySection } from "./Library";

type Section =
  | "appearance"
  | "computer"
  | "downloads"
  | "library"
  | "network"
  | "explore"
  | "updates"
  | "about";
// The sections in the groups the list shows them in.
const groups: ReadonlyArray<ReadonlyArray<Section>> = [
  ["appearance", "computer", "downloads", "library", "network", "explore"],
  ["updates", "about"],
];
const icons: Record<Section, LucideIcon> = {
  appearance: Palette,
  computer: Monitor,
  downloads: Download,
  library: LibraryIcon,
  network: Globe,
  explore: Compass,
  updates: RefreshCw,
  about: Info,
};
// The settings this window places; any other the core serves goes under Other.
const placed = new Set([
  "load_limit",
  "speed_limit",
  "route",
  "gentle",
  "sign_in_mode",
  "sign_in_use",
  "cookies_file",
  "browser",
  "slots.network",
  "slots.probe",
  "slots.cpu",
  "slots.gpu",
  "slots.upload",
  "encoder",
  "encoders",
  "connections",
  "start_at_login",
  "app_menu_entry",
  "remove_done",
  "related_videos",
  "incoming_port",
  "usage_reports",
  "library.look_in",
]);

/** `at`: `defaults` opens the Downloads section, which shows the user's defaults; `route`, the proxy's row; `about` and `updates`, their sections; `asks.vote`, the row that turns a vote's question on and off; `site_key.<site>`, that key's row. */
export function SettingsScreen({ at: open }: { at?: SettingsAt | undefined }) {
  const x = useText();
  const s = useStore();
  const [at, setAt] = useState<Section>(
    open === "defaults" || open === "encoders"
      ? "downloads"
      : open === "route"
        ? "network"
        : open === "about"
          ? "about"
          : open === "asks.vote"
            ? "computer"
            : open === "updates" || open?.startsWith("site_key.")
              ? "updates"
              : "appearance",
  );
  const [find, setFind] = useState("");
  // In less room, whether the section's page covers the list; while finding, the found rows do.
  const [opened, setOpened] = useState(open !== undefined);
  const pick = (k: Section) => {
    setFind("");
    setAt(k);
    setOpened(true);
  };
  const q = find.trim();
  // Library's section shows while the core serves its setting, which a core
  // that turns the library off doesn't.
  const libraryServed = s.settings.some(
    (r) => r.ref.key === "library.look_in" && r.notBuilt === undefined,
  );
  const listed = groups.map((g) => g.filter((k) => k !== "library" || libraryServed));
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // A row Enter jumped to, by its label: scrolled to and marked once it shows,
  // then forgotten, which takes its mark away. `choice`: it is a row of your
  // defaults, for this choice.
  const [jump, setJump] = useState<{ label: string; choice?: string | undefined } | undefined>(
    () => {
      if (open === "asks.vote") return { label: x.t("settings.asks.vote") };
      const key =
        open === "route"
          ? "route"
          : open === "encoders"
            ? "encoder"
            : open?.startsWith("site_key.")
              ? open
              : undefined;
      const setting = key === undefined ? undefined : s.settings.find((q) => q.ref.key === key);
      return key !== undefined && setting
        ? { label: x.t(`code.setting.${key}`, { defaultValue: setting.message }) }
        : undefined;
    },
  );
  useEffect(() => {
    if (!jump) return;
    let tries = 0;
    let t: ReturnType<typeof setTimeout> | undefined;
    let marked: HTMLElement | undefined;
    const look = () => {
      // Your defaults grow once the core says what they read: a row in them isn't there yet,
      // and one below them would move after it was scrolled to.
      if (body.current?.querySelector("[data-defaults] > section[aria-busy]"))
        return void (f = requestAnimationFrame(look));
      const scope = jump.choice ? document.querySelector("[data-defaults]") : body.current;
      const row = [...(scope?.querySelectorAll<HTMLElement>("[data-found]") ?? [])].find(
        (r) => r.dataset.found === jump.label && (jump.choice || !r.closest("[data-defaults]")),
      );
      if (!row && jump.choice) reveal(jump.choice);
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
  const toFirst = () => {
    const row = firstFound(body.current);
    const section = row?.closest<HTMLElement>("[data-section]")?.dataset.section as
      | Section
      | undefined;
    const label = row?.dataset.found;
    if (!row || !section || !label) return;
    pick(section);
    setJump({ label, choice: row.closest("[data-defaults]") ? row.dataset.choice : undefined });
  };
  const shown = q !== "" ? listed.flat() : [at];
  const where = q !== "" ? x.t("settings.found") : x.t(`settings.section.${at}`);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
                  setJump(undefined);
                }}
                onKeyDown={(e) => {
                  // An Enter that ends a word written in Japanese, Chinese or Korean isn't one to go.
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") toFirst();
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
              rows={listed.flat().map((k) => ({ key: k, ids: [k] }))}
              start={at}
              onPick={(k) => pick(k as Section)}
              onOpen={(k) => pick(k as Section)}
              className="flex flex-col gap-4"
            >
              {listed.map((g) => (
                <div key={g[0]} className="flex flex-col gap-0.5">
                  {g.map((k) => (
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
              {shown.map((k) => (
                <SectionPart key={k} k={k} titled={q !== ""}>
                  {k === "appearance" ? (
                    <Appearance />
                  ) : k === "computer" ? (
                    <Computer />
                  ) : k === "downloads" ? (
                    <Downloads />
                  ) : k === "library" ? (
                    <LibrarySection />
                  ) : k === "network" ? (
                    <Network />
                  ) : k === "explore" ? (
                    <ExploreSettings />
                  ) : k === "updates" ? (
                    <Updates />
                  ) : (
                    <About />
                  )}
                </SectionPart>
              ))}
              {q !== "" ? <SitesFound /> : null}
            </div>
          </FindCtx.Provider>
        </div>
      </ListPage>
    </div>
  );
}

/**
 * While finding, Sites' sign-in options, which live on Sites rather than in
 * a section here, under Sites' name; hidden with no match.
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

/** A section in Settings' list, shown beside it when picked; a long name wraps. */
function SectionRow({ k, shown, onPick }: { k: Section; shown: boolean; onPick: () => void }) {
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

/** The defaults' choices among found settings, under their own title. */
function FoundDefaults({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-defaults className={cn("flex flex-col gap-3", hideWhenEmpty)}>
      <h2 className="px-1 text-base font-semibold">{title}</h2>
      <FindScope title={title}>{children}</FindScope>
    </section>
  );
}

/** One section's groups; while finding, under the section's name, and hidden with no match. */
function SectionPart({
  k,
  titled,
  children,
}: {
  k: Section;
  titled: boolean;
  children: ReactNode;
}) {
  const x = useText();
  const title = x.t(`settings.section.${k}`);
  return (
    <div data-section={k} className={cn("flex flex-col gap-8", titled && hideWhenEmpty)}>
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
  if (!s.explore)
    return <p className="text-sm text-muted-foreground">{x.t("settings.desktopOnlyExplore")}</p>;
  return (
    <Group title={x.t("nav.explore")}>
      <Row label={engine} reset={reset}>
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
  );
}

/** What the desktop app does on its own computer, of which a browser has only the questions this device asks. */
function Computer() {
  const s = useStore();
  const x = useText();
  return s.shell ? (
    <ThisComputer shell={s.shell}>
      <LoginRow shell={s.shell} />
      <AppMenuRow />
    </ThisComputer>
  ) : (
    <>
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

/**
 * The device's profile, picked as the paste bar picks it, and under it the
 * user's defaults in place: the folder once, with a note when the
 * profile in use saves to a folder of its own.
 */
function Downloads() {
  const s = useStore();
  const x = useText();
  // Finding opens More settings, which stays open so a jump finds its row.
  const finding = useFind() !== "";
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (finding) setMore(true);
  }, [finding]);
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
  const saves =
    folder === undefined || profileFolder === undefined
      ? undefined
      : [
          {
            short: place ? value.bare("folder", place) : folder,
            full: place ? value.whole("folder", place) : folder,
            path: place === undefined,
          },
        ];
  const editors = <DefaultsEditors search={false} />;
  return (
    <>
      <Group title={x.t("settings.newDownloads")}>
        <Row label={x.t("settings.profile")} hint={x.t("settings.profileHint")}>
          <ProfileSwitcher defaultsInPlace saves={saves} />
        </Row>
        <FileFolderRow />
      </Group>
      {finding ? (
        <FoundDefaults title={x.t("settings.defaults")}>{editors}</FoundDefaults>
      ) : (
        <section data-defaults className="flex flex-col gap-3">
          <div>
            <h3 className="text-sm font-semibold">{x.t("settings.defaults")}</h3>
            <p className="text-xs text-muted-foreground">{x.t("settings.defaultsHint")}</p>
            {active && profileFolder && active.spec.choices?.["folder"] !== undefined ? (
              <p className="text-xs text-muted-foreground">
                {x.t("settings.profileFolder", {
                  profile: profileName(x.t, active),
                  folder: profileFolder,
                })}
              </p>
            ) : null}
          </div>
          {editors}
        </section>
      )}
      <Group title={x.t("settings.downloadList")}>
        <SettingRow k="remove_done" />
      </Group>
      <Group title={x.t("settings.speed")}>
        <SettingRow k="speed_limit" />
        <SettingRow k="slots.network" />
        <SettingRow k="gentle" />
      </Group>
      <Converting />
      {finding ? null : (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setMore(!more)}
          aria-expanded={more}
        >
          {x.t(more ? "settings.fewer" : "settings.more")}
          <ChevronDown className={cn(more && "rotate-180")} aria-hidden />
        </Button>
      )}
      {more ? (
        <Group title={x.t("settings.advanced")}>
          <SettingRow k="load_limit" />
          <SettingRow k="connections" />
          <SettingRow k="slots.probe" />
        </Group>
      ) : null}
      <Others />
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
        <SettingRow k="slots.gpu" />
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
      <Group title={x.t("settings.torrents")}>
        <SettingRow k="incoming_port" />
        <SettingRow k="slots.upload" />
      </Group>
    </>
  );
}

function Updates() {
  const s = useStore();
  const x = useText();
  const label = useActionText();
  const act = useAct();
  const q = s.queue;
  const u = useUpdate();
  const next = u?.next;
  // The running version's release notes, also once What's new's line is dismissed.
  const notes = q.actions.find((a) => a.code === "release_notes");
  // Whether an action is under way, such as a Restart to update whose download runs first.
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Group title={x.t("app.name")}>
        <Row
          label={x.t("settings.version", { version: q.daemon.app })}
          hint={
            u ? (
              <>
                <span className="block">
                  {x.t(
                    `settings.update.${u.byHand ? "steps" : u.state === "failed" ? "offered" : u.state}`,
                    {
                      version: u.version,
                    },
                  )}
                </span>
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
              x.t(codeKey("value", `UpdateCheck.${q.updateCheck}`), { defaultValue: "" })
            ) : null
          }
        >
          <span className="flex flex-wrap gap-2">
            {notes ? (
              <Button size="sm" variant="outline" onClick={() => void act(notes)}>
                {label(notes)}
              </Button>
            ) : null}
            {next ? (
              <Button
                size="sm"
                variant={u?.state === "downloading" ? "outline" : "default"}
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void act(next).finally(() => setBusy(false));
                }}
              >
                {label(next)}
              </Button>
            ) : null}
          </span>
        </Row>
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
    { k: "donate", icon: <Heart aria-hidden /> },
  ] as const;
  return (
    <>
      <Group title={x.t("settings.section.about")}>
        <Row
          icon={<AppMark />}
          label={x.t("settings.aboutVersion", { version: s.queue.daemon.app })}
          hint={runsOn ? x.t("settings.runsOn", runsOn) : null}
        />
        {upgraded ? (
          <Row icon={<Undo2 aria-hidden />} label={x.t("goBack.row")} hint={x.t("goBack.rowHint")}>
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
}: {
  k: string;
  label?: ReactNode;
  /** A mark before the name, for a row among others that have one. */
  icon?: ReactNode;
  /** In place of the setting's hint in the window's words, such as one that says what the core found. */
  hint?: ReactNode;
  controls?: (code: string) => boolean;
  /** `set` settles true once the core saved the value. */
  control?: (
    set: (v: unknown) => Promise<boolean>,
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
    const no = await write(v, o);
    setWhy(no);
    return no;
  };
  const set = async (v: unknown) => (await save(v)) === undefined;
  // A file picked in the app's chooser says why under the row too; a typed
  // one, in its dialog, which stays open for another.
  const choose = (title: string, at: string | undefined) => {
    setWhy(undefined);
    void pick("file", title, {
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
      reset={
        unset && {
          label: x.t("settings.reset", { name }),
          onReset: () => {
            setWhy(undefined);
            void act(unset);
          },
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
 */
export function LoginRow({ shell, icon }: { shell: Shell | undefined; icon?: ReactNode }) {
  const x = useText();
  return shell ? (
    <ShellLoginRow shell={shell} icon={icon} />
  ) : (
    <SettingRow k="start_at_login" icon={icon} hint={x.t("settings.loginHintNoShortcut")} />
  );
}

function ShellLoginRow({ shell, icon }: { shell: Shell; icon?: ReactNode }) {
  const x = useText();
  const { state: held, failed } = useHotkeyReading(shell);
  const { prefs } = useStore();
  // `off` while the preferences want the shortcut is the shell catching up
  // with them, as at start: the hint keeps what it says, so it doesn't flick.
  const notWorking =
    failed ||
    (held !== undefined && held._tag !== "registered" && (held._tag !== "off" || !prefs.hotkeyOn));
  return (
    <SettingRow
      k="start_at_login"
      icon={icon}
      hint={notWorking ? x.t("settings.loginHintNoShortcut") : undefined}
    />
  );
}

const MB = 1_000_000;
// The kinds of the settings this window places, for one that ships unset.
const switches = new Set(["start_at_login", "app_menu_entry"]);
const counts = new Set([
  "load_limit",
  "speed_limit",
  "slots.network",
  "slots.probe",
  "slots.cpu",
  "slots.gpu",
  "slots.upload",
  "connections",
  "incoming_port",
]);
// Paths to a file on the core's computer: typed, or chosen in the app's dialog.
const files = new Set(["cookies_file"]);
/**
 * A field whose text `save` takes on Enter, which keeps it focused, and as
 * it is left with text not saved yet. It shows `shown`, and again whenever
 * that changes, as a save the core took or a Reset does, unless the person
 * is typing another. A text too long for it shows its end, such as a path's
 * file name.
 */
function SavedInput({
  shown,
  save,
  ...props
}: Omit<ComponentProps<typeof Input>, "defaultValue" | "value"> & {
  shown: string;
  save: (typed: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const saved = useRef(shown);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const typing = document.activeElement === el && el.value !== saved.current;
    saved.current = shown;
    if (typing) return;
    if (el.value !== shown) el.value = shown;
    el.scrollLeft = el.scrollWidth;
  }, [shown]);
  const send = (typed: string) => {
    saved.current = typed;
    save(typed);
  };
  return (
    <Input
      {...props}
      ref={field}
      defaultValue={shown}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) send(e.currentTarget.value);
      }}
      onBlur={(e) => {
        if (e.target.value !== saved.current) send(e.target.value);
      }}
    />
  );
}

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
  /** Sets a switch, over whatever the record holds by then; settles with why the core didn't. */
  press: (on: boolean) => Promise<Unsaved | undefined>;
  /** Asks for a file on the core's computer, titled `title`, starting at `at`, and sets it. */
  choose: (title: string, at: string | undefined) => void;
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
  if (k === "gentle") {
    // A custom factor, set from the CLI or a batch, shows as it is until a level is picked.
    const custom =
      typeof value === "object" && value !== null ? (value as { factor?: number }) : undefined;
    return (
      <span className="flex items-center gap-2">
        {custom ? (
          <span className="text-xs text-muted-foreground">
            {x.t("settings.gentleCustom", { factor: custom.factor })}
          </span>
        ) : null}
        <ToggleGroup
          value={custom || value === undefined ? [] : [String(value)]}
          onValueChange={(v) => v[0] && set(v[0])}
          size="sm"
          variant="outline"
          disabled={disabled}
          aria-label={name}
        >
          {["off", "balanced", "careful"].map((g) => (
            <ToggleGroupItem key={g} value={g}>
              {x.t(`code.choice.gentle.${g}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </span>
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
        {["auto", "cpu"].map((g) => (
          <ToggleGroupItem key={g} value={g}>
            {x.t(`code.choice.encoder.${g}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    );
  if (k === "route")
    return (
      <RouteControl value={value} computer={r.computer} name={name} disabled={disabled} set={set} />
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
  if (placedHere && counts.has(k)) {
    const speed = k === "speed_limit";
    const unit = speed ? x.t("settings.mbps") : undefined;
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
          shown={own === undefined ? "" : String(speed ? (own as number) / MB : own)}
          placeholder={r.shipped !== undefined ? x.number(r.shipped as number) : unsetWords}
          save={(typed) => {
            const n = numberTyped(typed, unit ? [unit, "MB/s"] : []);
            setRefused(!n.ok);
            if (!n.ok) return;
            if (n.value === undefined) set(undefined);
            else set(speed ? Math.round(n.value * MB) : Math.round(n.value));
          }}
        />
        {unit}
        {refused ? (
          <span id={`${k}-refused`} className="basis-full text-xs text-destructive">
            {x.t("settings.notANumber")}
          </span>
        ) : null}
      </span>
    );
  }
  if (placedHere && files.has(k))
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
        {/* A file on the core's computer, which the core checks once it is set. */}
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          aria-label={x.t("settings.chooseFileName", { name })}
          onClick={() =>
            choose(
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

// This computer's way out, directly, or through a proxy once its address is
// typed: the choice of Proxy alone writes nothing, so no download is sent to
// an empty address.  Following this computer, the core's `computer` says
// how it goes out now.
function RouteControl({
  value,
  computer,
  name,
  disabled,
  set,
}: {
  value: unknown;
  computer: { readonly _tag: string; readonly url?: string } | undefined;
  name: string;
  disabled: boolean;
  set: (v: unknown) => void;
}) {
  const x = useText();
  const route = (value ?? { _tag: "system" }) as { _tag: string; url?: string };
  const [picked, setPicked] = useState(route._tag);
  useEffect(() => setPicked(route._tag), [route._tag, route.url]);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <ToggleGroup
        value={[picked]}
        onValueChange={(v) => {
          if (!v[0]) return;
          setPicked(v[0]);
          if (v[0] !== "proxy" && route._tag !== v[0]) set({ _tag: v[0] });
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
          shown={route.url ?? ""}
          disabled={disabled}
          save={(typed) => {
            const url = typed.trim();
            if (url && url !== route.url) set({ _tag: "proxy", url });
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

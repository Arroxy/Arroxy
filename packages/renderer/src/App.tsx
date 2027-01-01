// The window: the sidebar's screens and its Coming group, the screen shown, and the toasts.
// Theme, zoom and direction follow the device's preferences and language.
import { pathInBrief } from "@/components/coded";
import { CrashGuard } from "@/components/crash-guard";
import {
  lazy,
  type CSSProperties,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MessageSquare } from "lucide-react";
import { toast as showToast } from "sonner";
import {
  Sidebar,
  SidebarFooter,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { Toaster } from "@/components/ui/sonner";
import type { PaneShown } from "@/components/pane";
import { paneMin, Split } from "@/components/split";
import { EditPane } from "@/screens/profiles/EditPane";
import { useEditHost } from "@/screens/profiles/useEditHost";
import { EditLayerCtx } from "@/view/editLayer";
import { MOBILE_BREAKPOINT, useIsMobile, useNarrower } from "@/hooks/use-mobile";
import {
  type Action,
  StoreProvider,
  type Toast,
  useAdds,
  useNamedTasks,
  useSearches,
  useStore,
  useOff,
} from "@/store";
import { dirOf, useText } from "@/i18n";
import { useTranslation } from "react-i18next";
import { showLanguage } from "@/lib/i18n";
import { QueueScreen } from "@/screens/queue/QueueScreen";
import { FoldersPane } from "@/screens/library/FoldersPane";
import { FilePane, ItemPane } from "@/screens/library/ItemPane";
import { useLibraryOn } from "@/view/libraryEntries";
import { LibraryScreen } from "@/screens/library/LibraryScreen";
import { PlayingOn } from "@/screens/playing/PlayingOn";
import { fillsPage } from "@/screens/transcripts/room/places";
import { AskFirst } from "@/screens/transcripts/make/Question";
import { LibraryTrash } from "@/view/libraryTrash";
import { ProfilesScreen } from "@/screens/profiles/ProfilesScreen";
import { SettingsScreen } from "@/screens/settings/SettingsScreen";
import { SignInsScreen } from "@/screens/signins/SignInsScreen";
import { pageMin } from "@/screens/explore/DownloadsPanel";
import { ExploreScreen } from "@/screens/explore/ExploreScreen";
import { QueueFigure } from "@/screens/nav/QueueFigure";
import { CanDoEntry, CommunityLinks, ScreensNav, SettingsEntry } from "@/screens/nav/ScreensNav";
import { AgentsScreen } from "@/screens/agents/AgentsScreen";
import { ComingPage } from "@/screens/coming/ComingPage";
import { bridge } from "@/live/bridge";
import { Feedback, useFeedbackForm } from "@/screens/feedback/Feedback";
import { UpgradeImport } from "@/screens/upgrade/UpgradeImport";
import { GoBack } from "@/screens/upgrade/GoBack";
import { WhatsNew } from "@/screens/upgrade/WhatsNew";
import { ActionPane } from "@/screens/actions/ActionPane";
import { TranscriptsScreen } from "@/screens/transcripts/TranscriptsScreen";
import { GetSubtitles, GetSubtitlesOfSeveral } from "@/screens/actions/GetSubtitles";
import { SpeedPane } from "@/screens/actions/SpeedPane";
import { SidebarAsk } from "@/screens/feedback/AskCard";
import { StartupScreen } from "@/screens/startup/StartupScreen";
import { FirstStart, welcomeOf } from "@/screens/firstStart/FirstStart";
import { TermsPage, termsNoticeOf } from "@/screens/firstStart/Terms";
import { Gallery } from "@/screens/startup/Gallery";
import { type Came, DetailsReading, type Step, TaskDetails } from "@/screens/details/TaskDetails";
import { type PasteShows, PastePaneContext, PastePaneSlot } from "@/screens/queue/pastePane";
import { AddFlowProvider } from "@/screens/queue/addFlow";
import { type Answered, nextAsking, noteAnswered } from "@/view/steps";
import { paneName } from "@/screens/details/paneName";
import { useAct, useActionText } from "@/view/action";
import { PickProvider } from "@/view/pick";
import { PinsProvider } from "@/view/pins";
import { SaidLines, ToastPlace, toastDuration } from "@/view/said";
import { LAYER_PAD, ToastButtonRow } from "@/components/toast-parts";
import { useLineText } from "@/view/refused";
import type { ExploreToasts } from "@arroxy/client/explore";
import type { Refused } from "@/view/layer";
import {
  type At,
  FeedbackCtx,
  GoBackPaneCtx,
  GoCtx,
  LandedCtx,
  ImportPaneCtx,
  NotesPaneCtx,
  ActionPaneCtx,
  type ActionShown,
  ScreenCtx,
  FOLDERS,
  useItemPane,
  shownKey,
  type Screen,
  UncoverCtx,
} from "@/view/nav";
import { MainFeet, useMainEdgeWidth, useMainFootHeight } from "@/components/main-foot";
import { useMenu } from "@/useMenu";
import { useZoomKeys } from "@/zoomKeys";
import { addBeside, putPanel, useDownloadsPanel } from "@/view/downloadsPanel";
import { paintText, sidebarWidth } from "@/view/text";
import { paintColours, rememberShown, useGlass } from "@/view/theme";
import { paintZoom } from "@/view/zoom";
import { SleepBar } from "@/components/sleep-bar";
import { UpdateBar, UpdateItem } from "@/components/update-bar";
import { TopArea, TopStrip } from "@/view/topRow";
import { useCommandKeys } from "@/commands/dispatch";

/** Reads the queue here, so that a change of its figure draws nothing else of the window. */
function SidebarFigure() {
  return <QueueFigure queue={useStore().queue} />;
}

export function App() {
  // The dev renderer's state gallery: every startup state and the tray menu's.
  if (import.meta.env.DEV && location.hash === "#gallery") return <Gallery />;
  return (
    <StoreProvider>
      <Directed>
        <TooltipProvider>
          <PickProvider>
            <PinsProvider>
              <Window />
            </PinsProvider>
          </PickProvider>
        </TooltipProvider>
      </Directed>
    </StoreProvider>
  );
}

/** Base UI's controls in the direction of the language shown, so a slider runs from its start. */
function Directed({ children }: { children: ReactNode }) {
  // The language's direction alone, as `useText` reads it, without the rest of the window's text.
  const { i18n: shown } = useTranslation();
  return (
    <DirectionProvider direction={dirOf(shown.resolvedLanguage ?? shown.language)}>
      {children}
    </DirectionProvider>
  );
}

function usePrefs() {
  const s = useStore();
  useZoomKeys();
  const { theme, lightTheme, darkTheme, contrast, accent, glass, font, textSize, zoom, language } =
    s.prefs;
  // Only the core's own answer is kept; before it, the store gives the kept one.
  const ready = s.connection._tag === "ready";
  useEffect(() => {
    if (ready)
      rememberShown({
        theme,
        lightTheme,
        darkTheme,
        contrast,
        accent,
        glass,
        font,
        textSize,
        language,
        zoom,
      });
  }, [
    theme,
    lightTheme,
    darkTheme,
    contrast,
    accent,
    glass,
    font,
    textSize,
    language,
    zoom,
    ready,
  ]);
  useEffect(
    () => paintColours({ theme, lightTheme, darkTheme, contrast, accent, glass }),
    [theme, lightTheme, darkTheme, contrast, accent, glass],
  );
  useEffect(() => paintText({ font, textSize }), [font, textSize]);
  useEffect(() => paintZoom(zoom), [zoom]);
  useEffect(() => void showLanguage(language), [language]);
}

// Whether the sidebar is open: a convenience of this window, kept across starts.
const sidebarKey = "arroxy.sidebar.open";
const sidebarOpen = () => {
  try {
    return localStorage.getItem(sidebarKey) !== "0";
  } catch {
    return true;
  }
};
const keepSidebar = (open: boolean) => {
  try {
    localStorage.setItem(sidebarKey, open ? "1" : "0");
  } catch {
    // Not kept: it opens next time.
  }
};

/** What first start sits in: the window's look as the user sets it, over nothing else. */
function FirstStartWindow({ children }: { children: ReactNode }) {
  usePrefs();
  // Toasts show with no sidebar beside them, and rise above the footer, which says its height.
  const where = { "--toast-start": "1rem" } as CSSProperties;
  return (
    <div className="flex h-screen flex-col" style={where}>
      {/* The window's main landmark, as the frame's is for every other screen; the toasts
          stay outside it, as they do there. */}
      <main className="min-h-0 flex-1">{children}</main>
      <Toasts over={false} />
    </div>
  );
}

function Window() {
  useCommandKeys();
  const [screen, setScreen] = useState<Screen>("queue");
  const [at, setAt] = useState<At>({});
  // Each go is a visit of its own, so going again where the window already is (a coming
  // feature's thumb pressed twice) opens that page afresh.
  const [visit, setVisit] = useState(0);
  // The same one always: whatever reads it draws again only for its own changes.
  const here = useRef<{ readonly screen: Screen; readonly at: At }>({ screen: "queue", at: {} });
  const go = useCallback((to: Screen, place: At = {}) => {
    const from = here.current;
    // A text or a playlist's texts opened in the Library lead back there, whichever of them comes next.
    const inLibrary = from.screen === "library" ? from.at : from.at.inLibrary;
    const where =
      to === "transcripts" &&
      (place.item ?? place.list) !== undefined &&
      place.inLibrary === undefined &&
      inLibrary !== undefined
        ? { ...place, inLibrary }
        : place;
    here.current = { screen: to, at: where };
    setAt(where);
    setScreen(to);
    setVisit((v) => v + 1);
  }, []);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- a new one for each go, also to the same place
  const landed = useMemo(() => ({ at }), [at, visit]);
  // Whether Explore's page shows, the toasts then over it (ToastPlace).
  const [over, setOver] = useState(false);
  const s = useStore();
  // First start covers the whole window while this device's `welcome` notice
  // stands; See what's new at its end opens What's new beside the queue.
  const first = s.connection._tag === "ready" ? welcomeOf(s.device) : undefined;
  // With first start over, as after an update, what Arroxy is for covers it alone.
  const terms =
    s.connection._tag === "ready" && first === undefined ? termsNoticeOf(s.queue) : undefined;
  const [news, setNews] = useState(false);
  return (
    <MainFeet>
      {terms !== undefined ? (
        <FirstStartWindow>
          <TermsPage
            updated={(terms.params as { readonly updated?: boolean } | undefined)?.updated === true}
          />
        </FirstStartWindow>
      ) : first !== undefined ? (
        <FirstStartWindow>
          <FirstStart notice={first.notice} welcome={first.welcome} onWhatsNew={setNews} />
        </FirstStartWindow>
      ) : (
        <GoCtx.Provider value={go}>
          <ScreenCtx.Provider value={screen}>
            <LandedCtx.Provider value={landed}>
              {/* The add bar's work outlives Downloads and a reconnect: above both. */}
              <AddFlowProvider here={screen === "queue"} goHere={() => go("queue")}>
                <ToastPlace.Provider value={setOver}>
                  <Frame
                    screen={screen}
                    at={at}
                    visit={visit}
                    setScreen={go}
                    over={over}
                    notes={news}
                  />
                </ToastPlace.Provider>
              </AddFlowProvider>
            </LandedCtx.Provider>
          </ScreenCtx.Provider>
        </GoCtx.Provider>
      )}
    </MainFeet>
  );
}

// Its loops draw parts of many screens, so its code loads when it first opens.
const CanDoPage = lazy(() => import("@/screens/canDo/CanDoPage"));

// A sidebar item.  The sidebar is never a sheet over the screen, so a pick
// leaves it as it is.
const NavButton = SidebarMenuButton;

// Only a checkout's app has the dev Scenarios screen: a package's build
// defines `__ARROXY_PACKAGED__` as true, which leaves these two out of the
// bundle, their chunk with them (the shell's bundle test checks it).
declare const __ARROXY_PACKAGED__: boolean | undefined;
const DEV_APP = !(typeof __ARROXY_PACKAGED__ === "boolean" && __ARROXY_PACKAGED__);
const DevScenariosItem = DEV_APP ? lazy(() => import("@/dev/Scenarios")) : undefined;
const DevScenariosScreen = DEV_APP
  ? lazy(() => import("@/dev/Scenarios").then((m) => ({ default: m.ScenariosScreen })))
  : undefined;

function Frame({
  screen,
  at,
  visit,
  setScreen,
  over,
  notes,
}: {
  screen: Screen;
  at: At;
  /** Counts the window's goes: a page keyed by it opens afresh on each. */
  visit: number;
  setScreen: (s: Screen, at?: At) => void;
  /** Explore's page shows (ToastPlace). */
  over: boolean;
  /** What's new opens with the window. */
  notes: boolean;
}) {
  const s = useStore();
  const x = useText();
  const searching = useSearches();
  usePrefs();
  const [chosen, setSelected] = useState<string>();
  // The screen whose download the details show: they stay with it, shown
  // again when the user comes back to it, and never over another screen.
  const [owner, setOwner] = useState(screen);
  const selected = owner === screen ? chosen : undefined;
  // After Choose…, the paste's or a row's: the tasks whose questions the
  // details step through, and how the one shown was reached among
  // them, which says where focus goes; none when it was opened some other way.
  const [steps, setSteps] = useState<{
    readonly ids: ReadonlyArray<string>;
    readonly came?: Came;
  }>();
  // The paste's choices or Several links in the side pane, drawn there by
  // the paste bar; opening a download's details takes the pane's place, and
  // the pane closes.
  const [pasteShows, setPasteShows] = useState<PasteShows>();
  const [pasteWriting, setPasteWriting] = useState<{ writing: boolean; refused?: Refused }>({
    writing: false,
  });
  const setWriting = useCallback(
    (writing: boolean, refused?: Refused) =>
      setPasteWriting({ writing, ...(refused && { refused }) }),
    [],
  );
  const [thisSlot, setThisSlot] = useState<HTMLElement | null>(null);
  const [thisForm, setThisForm] = useState<PaneShown>({ page: false, back: "", top: undefined });
  // The feedback form in the side pane, beside any screen and kept open
  // across them until closed; its draft lives here, so closing it unsent or
  // moving to another screen loses nothing.
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const form = useFeedbackForm();
  // The import's question after old Arroxy, which its notice opens beside the queue.
  const [importOpen, setImportOpen] = useState(false);
  // Going back to old Arroxy's steps, which About opens beside Settings.
  const [goBackOpen, setGoBackOpen] = useState(false);
  // What's new, which the release-notes action opens beside any screen.
  const [notesOpen, setNotesOpen] = useState(notes);
  // An action on a downloaded file, which a row's menu opens beside any screen.
  const [actionShown, setActionShown] = useState<ActionShown>();
  // Only one shows at a time: opening the pane leaves the details. Stable, since
  // the paste bar closes the pane when it unmounts.
  const showPaste = useCallback((what: PasteShows | undefined) => {
    if (what) {
      setSelected(undefined);
      setSteps(undefined);
      setFeedbackOpen(false);
      setImportOpen(false);
      setGoBackOpen(false);
      setNotesOpen(false);
      setActionShown(undefined);
    }
    setPasteShows(what);
  }, []);
  const hidePaste = useCallback(
    (what: PasteShows) => setPasteShows((now) => (now === what ? undefined : now)),
    [],
  );
  // The form asks the shell for the window's picture before it shows, so a
  // screenshot is of the window as it was, and keeps it until the form
  // closes.  A shell that is slow or has none lets the form open without.
  const feedbackShown = useRef(false);
  const feedbackOpening = useRef(false);
  const hold = form.hold;
  const aim = form.aim;
  const openFeedback = useCallback(
    (about?: string) => {
      aim(about);
      if (feedbackShown.current || feedbackOpening.current) return;
      feedbackOpening.current = true;
      const capture = bridge()?.captureWindow;
      const shot: Promise<Uint8Array | undefined> =
        capture === undefined
          ? Promise.resolve(undefined)
          : Promise.race([
              capture().catch(() => undefined),
              new Promise<undefined>((done) => setTimeout(done, 2000)),
            ]);
      void shot.then((png) => {
        hold(png);
        feedbackOpening.current = false;
        setSelected(undefined);
        setSteps(undefined);
        setPasteShows(undefined);
        setImportOpen(false);
        setGoBackOpen(false);
        setNotesOpen(false);
        setActionShown(undefined);
        setFeedbackOpen(true);
      });
    },
    [aim, hold],
  );
  useEffect(() => {
    feedbackShown.current = feedbackOpen;
    if (!feedbackOpen) hold(undefined);
  }, [feedbackOpen, hold]);

  const importPane = useMemo(
    () => ({
      open: importOpen,
      show: () => {
        setSelected(undefined);
        setSteps(undefined);
        setPasteShows(undefined);
        setFeedbackOpen(false);
        setGoBackOpen(false);
        setNotesOpen(false);
        setActionShown(undefined);
        setImportOpen(true);
      },
    }),
    [importOpen],
  );
  const notesPane = useMemo(
    () => ({
      open: notesOpen,
      show: () => {
        setSelected(undefined);
        setSteps(undefined);
        setPasteShows(undefined);
        setFeedbackOpen(false);
        setImportOpen(false);
        setGoBackOpen(false);
        setActionShown(undefined);
        setNotesOpen(true);
      },
    }),
    [notesOpen],
  );
  const goBackPane = useMemo(
    () => ({
      open: goBackOpen,
      show: () => {
        setSelected(undefined);
        setSteps(undefined);
        setPasteShows(undefined);
        setFeedbackOpen(false);
        setImportOpen(false);
        setNotesOpen(false);
        setActionShown(undefined);
        setGoBackOpen(true);
      },
    }),
    [goBackOpen],
  );
  // On Explore, what a download's row opens shows in its Downloads panel, which the opening brings
  // out; hidden again, the panel keeps it. Anything else opens beside the screen, as everywhere.
  const onExplore = screen === "explore" && s.explore !== undefined;
  // An add begun on Explore's page itself, such as its link's own menu, or a download the page
  // asked for.  Heard on every screen: it comes once the sign-ins reached the core, and the person
  // may have left Explore by then.
  const { explore } = s;
  const sends = useRef(s.send);
  sends.current = s.send;
  useEffect(
    () =>
      explore?.onAdd((call) => {
        const a = { code: "download", call } as Action;
        void addBeside((told) => sends.current(a, [], told));
      }),
    [explore],
  );
  // Whether the side pane shows a result by itself, which an action opened from there leaves
  // there again as it closes.
  const byItself = useRef(false);
  const actionPane = useMemo(
    () => ({
      shown: actionShown,
      show: (a: ActionShown) => {
        if (!byItself.current) setSelected(undefined);
        setSteps(undefined);
        setPasteShows(undefined);
        setFeedbackOpen(false);
        setImportOpen(false);
        setGoBackOpen(false);
        setNotesOpen(false);
        setActionShown(a);
        if (onExplore) putPanel({ open: true });
      },
    }),
    [actionShown, onExplore],
  );
  // The Library entry whose details show, beside the Library alone. Opening one takes the
  // pane; what opens after covers it, and leaves it there again as it closes.
  const { shown: itemShown, show: showItem } = useItemPane();
  const library = useLibraryOn();
  const item = screen === "library" ? itemShown : undefined;
  useEffect(() => {
    if (itemShown === undefined) return;
    setFeedbackOpen(false);
    setImportOpen(false);
    setGoBackOpen(false);
    setNotesOpen(false);
    setActionShown(undefined);
  }, [itemShown]);
  // The editor of a profile or your defaults covers the side pane, whatever it shows, which
  // stays as it is under it; anything that takes the side pane after the editor opened ends it.
  const paneNow = `${screen}|${selected ?? ""}|${pasteShows ?? ""}|${feedbackOpen}|${importOpen}|${goBackOpen}|${notesOpen}|${actionShown ? shownKey(actionShown) : ""}|${item ?? ""}`;
  const paneAtOpen = useRef(paneNow);
  const edit = useEditHost(() => {
    paneAtOpen.current = paneNow;
    // Over a download's details, it shows where they are.
    if (onExplore && (selected !== undefined || actionShown !== undefined))
      putPanel({ open: true });
  });
  const dismissEdit = edit.dismiss;
  useEffect(() => {
    if (paneNow !== paneAtOpen.current) dismissEdit();
  }, [paneNow, dismissEdit]);
  useMenu(setScreen, openFeedback, notesPane.show);
  // Whether this core can send feedback at all, read once per connection.
  const ready = s.connection._tag === "ready";
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    s.feedback().then(
      (r) => live && setOffered(r !== undefined),
      () => live && setOffered(false),
    );
    return () => {
      live = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per connection, not per render
  }, [ready]);
  const feedbackPane = useMemo(
    () => ({ open: feedbackOpen, show: openFeedback, offered }),
    [feedbackOpen, openFeedback, offered],
  );
  // Closes whatever pane shows, for what is about to use the main area under it.
  const uncover = useCallback(() => {
    setSelected(undefined);
    setSteps(undefined);
    setPasteShows(undefined);
    setFeedbackOpen(false);
    setImportOpen(false);
    setGoBackOpen(false);
    setNotesOpen(false);
    setActionShown(undefined);
    dismissEdit();
  }, [dismissEdit]);
  // The visit whose task the person has left since: coming back to that one is no new visit,
  // so no field of its details takes the focus again.
  const [left, setLeft] = useState<At>();
  // What else the side pane may show.
  const closeOthers = () => {
    setPasteShows(undefined);
    setFeedbackOpen(false);
    setImportOpen(false);
    setGoBackOpen(false);
    setNotesOpen(false);
    setActionShown(undefined);
  };
  // Opening a task outside the steps leaves them.
  const select = (id: string | undefined, through?: ReadonlyArray<string>) => {
    if (id !== at.task) setLeft(at);
    if (id !== undefined) closeOthers();
    if (id !== undefined && onExplore) putPanel({ open: true });
    setSelected(id);
    setOwner(screen);
    setSteps(
      through
        ? { ids: through, came: "choose" }
        : id && steps?.ids.includes(id)
          ? { ids: steps.ids }
          : undefined,
    );
  };
  // Transcripts with a text open in it, once Arroxy makes texts; until then one opens in the pane.
  const makesTexts = useOff()?.has("reading") === false;
  const reads = makesTexts && screen === "transcripts" && at.item !== undefined;
  // A download another screen shows, as Watch's Show does: its details open where it lands,
  // focus on them, as a Choose… opens them.
  useEffect(() => {
    const file = at.result ?? at.own;
    // An open text has the screen, not the pane, which leaves it the room.
    if (reads) return uncover();
    if (at.task === undefined && file === undefined) return;
    // A file's stays open though its download was removed (`alone`), so it is no step, which goes with it.
    select(at.task, file === undefined ? [at.task!] : undefined);
    if (file !== undefined) closeOthers();
    // Also where its details lie under the editor already.
    dismissEdit();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per go, not per render
  }, [at]);
  const go = (id: string, came: Came) => {
    setSelected(id);
    setSteps((st) => st && { ids: st.ids, came });
  };
  // The shown task and the steps', ended ones too.
  const shown = useNamedTasks({
    ids: [...(steps?.ids ?? []), ...(selected === undefined ? [] : [selected])],
  });
  const taskOf = (id: string) => shown.tasks.find((t) => t.ref.id === id);
  // The steps whose tasks are still there, and where the shown one is among them.
  const live = steps?.ids.filter((id) => taskOf(id) !== undefined) ?? [];
  const here = selected === undefined ? -1 : live.indexOf(selected);
  const step: Step | undefined =
    here >= 0 && live.length > 1
      ? {
          n: here + 1,
          count: live.length,
          before: here > 0 ? () => go(live[here - 1]!, "before") : undefined,
          after: here < live.length - 1 ? () => go(live[here + 1]!, "after") : undefined,
        }
      : undefined;
  // A step whose task went, removed from another window or device, gives
  // way to the next still there; with none, the details close.
  const gone =
    shown.complete &&
    steps !== undefined &&
    selected !== undefined &&
    steps.ids.includes(selected) &&
    here < 0;
  useEffect(() => {
    if (!gone || !steps || selected === undefined) return;
    const i = steps.ids.indexOf(selected);
    const next = [...steps.ids.slice(i + 1), ...steps.ids.slice(0, i)].find((id) =>
      live.includes(id),
    );
    if (next) go(next, "choose");
    else select(undefined);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs as the step's task goes
  }, [gone]);
  const picked = selected === undefined ? undefined : taskOf(selected);
  const ledTo = at !== left && at.task === picked?.ref.id ? at : undefined;
  // A file by itself, on its transcript, where no download here shows it: it was removed
  // from Downloads, or changed into another since, or lies in a folder of the person's own.
  const alone =
    !reads &&
    at !== left &&
    selected === at.task &&
    shown.complete &&
    (at.result === undefined || picked?.result?.ref.id !== at.result)
      ? (at.result ?? at.own)
      : undefined;
  useEffect(() => {
    byItself.current = alone !== undefined;
  });
  // A side pane already open stays open, empty, while a picked download no list here holds is
  // read, so picking another never closes the pane; that it is gone, or can't be read, does.
  // A closed one waits, since the download may be gone.
  const sideOpen = useRef(false);
  const reading =
    sideOpen.current && selected !== undefined && picked === undefined && shown.reading;
  // Answered: the next still asking, after this one and then from the start;
  // with none left, the details stay on this download. A download not
  // opened among a paste's questions answers like that only when it is a list,
  // whose task goes on; a video only starts, so its pane closes with its
  // answer.
  const stays =
    here >= 0 ||
    (picked !== undefined &&
      (picked.summary?.list !== undefined || picked.choicesReach === "entries"));
  // The questions answered here: a record may show one a moment after its answer.
  const answeredQuestions = useRef<Answered>(new Map());
  const answered = stays
    ? () => {
        if (here < 0) return;
        if (picked) noteAnswered(answeredQuestions.current, picked);
        const next = nextAsking(live, here, taskOf, answeredQuestions.current);
        if (next) go(next, "choose");
      }
    : undefined;
  // A small window collapses the sidebar to its icon rail, never a sheet
  // over the screen; a window grown back opens it as it was kept.  The
  // collapse itself isn't kept, only what the user picks.
  const small = useIsMobile();
  const filled = fillsPage.use();
  const [open, setOpen] = useState(() => window.innerWidth >= MOBILE_BREAKPOINT && sidebarOpen());
  useEffect(() => setOpen(small ? false : sidebarOpen()), [small]);
  const sideShows =
    edit.shown !== undefined ||
    feedbackOpen ||
    importOpen ||
    goBackOpen ||
    notesOpen ||
    actionShown !== undefined ||
    picked !== undefined ||
    alone !== undefined ||
    reading ||
    item !== undefined ||
    (pasteShows !== undefined && screen === "queue");
  useEffect(() => {
    sideOpen.current = sideShows;
  });
  const sideLabel = edit.shown
    ? x.t("profiles.editLabel")
    : feedbackOpen
      ? x.t("feedback.title")
      : importOpen
        ? x.t("upgradeImport.title")
        : goBackOpen
          ? x.t("goBack.title")
          : notesOpen
            ? x.t("whatsNew.title")
            : actionShown
              ? x.t(actionShown.result ? "actionPane.label" : "speedPane.label")
              : alone !== undefined
                ? x.t(library ? "library.pane.label" : "details.tab.transcript")
                : !picked && pasteShows
                  ? x.t(
                      pasteShows === "several"
                        ? searching
                          ? "several.title"
                          : "several.links.title"
                        : pasteShows === "paste"
                          ? "pastePane.label"
                          : "add.choicesLabel",
                    )
                  : picked && paneName(picked)
                    ? x.t(paneName(picked)!.key, paneName(picked)!.values)
                    : x.t(
                        picked || reading || !item
                          ? "details.label"
                          : item === FOLDERS
                            ? "library.folders.title"
                            : "library.pane.label",
                      );
  const closeSide = () => {
    closeOthers();
    showItem(undefined);
    setLeft(at);
    select(undefined);
  };
  const side = !sideShows ? null : (
    <>
      {/* Under the editor, the pane it covers stays as it is, out of reach. */}
      <div className={edit.shown ? "hidden" : "contents"} inert={edit.shown !== undefined}>
        {/* A pane's own close is in what failed, so its message closes it. */}
        <CrashGuard
          part={
            feedbackOpen
              ? "pane:feedback"
              : importOpen
                ? "pane:import"
                : goBackOpen
                  ? "pane:goBack"
                  : notesOpen
                    ? "pane:notes"
                    : actionShown
                      ? "pane:action"
                      : picked || alone || reading
                        ? "pane:details"
                        : item === FOLDERS
                          ? "pane:folders"
                          : item
                            ? "pane:item"
                            : "pane:paste"
          }
          {...(picked ? { at: picked.ref.id } : {})}
          feedback={!feedbackOpen}
          close={closeSide}
        >
          {feedbackOpen ? (
            <Feedback form={form} onClose={() => setFeedbackOpen(false)} />
          ) : importOpen ? (
            <UpgradeImport onClose={() => setImportOpen(false)} />
          ) : goBackOpen ? (
            <GoBack onClose={() => setGoBackOpen(false)} />
          ) : notesOpen ? (
            <WhatsNew onClose={() => setNotesOpen(false)} />
          ) : actionShown?.result && actionShown.action.code === "get_subtitles" ? (
            <GetSubtitles
              key={shownKey(actionShown)}
              action={actionShown.action}
              result={actionShown.result}
              onClose={() => setActionShown(undefined)}
            />
          ) : actionShown?.action.code === "get_subtitles" ? (
            <GetSubtitlesOfSeveral
              key={shownKey(actionShown)}
              action={actionShown.action}
              onClose={() => setActionShown(undefined)}
            />
          ) : actionShown?.result ? (
            <ActionPane
              key={shownKey(actionShown)}
              action={actionShown.action}
              result={actionShown.result}
              also={actionShown.also}
              onClose={() => setActionShown(undefined)}
            />
          ) : actionShown ? (
            <SpeedPane
              key={shownKey(actionShown)}
              action={actionShown.action}
              // Its field can take focus once the pane shows.
              shown={edit.shown === undefined}
              onClose={() => setActionShown(undefined)}
            />
          ) : alone !== undefined ? (
            <FilePane key={alone} at={at} onClose={closeSide} />
          ) : picked ? (
            <TaskDetails
              key={picked.ref.id}
              t={picked}
              onClose={() => select(undefined)}
              step={step}
              onAnswered={answered}
              came={steps?.came}
              newLink={
                // Its field can take focus once the pane shows.
                ledTo?.newLink && edit.shown === undefined ? ledTo : undefined
              }
              atRow={ledTo?.row && ledTo}
              atTab={ledTo?.tab && ledTo}
              atLeftOut={ledTo?.leftOut && ledTo}
            />
          ) : reading ? (
            <DetailsReading onClose={() => select(undefined)} />
          ) : item === FOLDERS ? (
            <FoldersPane onClose={() => showItem(undefined)} />
          ) : item ? (
            <ItemPane key={item} of={item} onClose={() => showItem(undefined)} />
          ) : pasteShows && screen === "queue" ? (
            <PastePaneSlot setSlot={setThisSlot} setForm={setThisForm} />
          ) : null}
        </CrashGuard>
      </div>
      {edit.shown ? (
        <CrashGuard part="pane:edit" close={edit.dismiss}>
          <EditPane
            target={edit.shown.target}
            at={edit.shown.at}
            onClose={edit.close}
            onLeave={edit.dismiss}
          />
        </CrashGuard>
      ) : null}
    </>
  );
  const ofDownload = picked !== undefined || reading || actionShown !== undefined;
  const inPanel = onExplore && ofDownload;
  // Where the sidebar, the page and the panel don't all fit, the sidebar folds to its icons while
  // the panel shows.
  const panelShows = useDownloadsPanel().open === true && onExplore;
  const crowded = useNarrower(parseFloat(sidebarWidth(s.prefs.textSize)) + pageMin + paneMin);
  const folded = panelShows && crowded;

  return (
    <EditLayerCtx.Provider value={edit.open}>
      <FeedbackCtx.Provider value={feedbackPane}>
        <ImportPaneCtx.Provider value={importPane}>
          <GoBackPaneCtx.Provider value={goBackPane}>
            <NotesPaneCtx.Provider value={notesPane}>
              <ActionPaneCtx.Provider value={actionPane}>
                <SidebarProvider
                  noSheet
                  className="h-svh"
                  open={open && !folded}
                  onOpenChange={(o) => {
                    // The one asked for last shows.
                    if (o && folded) putPanel({ open: false });
                    setOpen(o);
                    keepSidebar(o);
                  }}
                  style={
                    { "--sidebar-width": sidebarWidth(s.prefs.textSize) } as React.CSSProperties
                  }
                >
                  <Sidebar
                    side={x.dir === "rtl" ? "right" : "left"}
                    collapsible="icon"
                    role="navigation"
                    aria-label={x.t("app.name")}
                  >
                    <TopArea whole>
                      <ScreensNav screen={screen} at={at} go={setScreen} needs={s.queue.needsYou} />
                    </TopArea>
                    <SidebarFooter>
                      <SidebarMenu>
                        <CanDoEntry
                          active={screen === "canDo"}
                          onClick={() => setScreen("canDo")}
                        />
                      </SidebarMenu>
                      <SidebarSeparator />
                      <SidebarFigure />
                      <SidebarAsk />
                      <SidebarMenu>
                        {offered ? (
                          <SidebarMenuItem>
                            <NavButton
                              isActive={feedbackOpen}
                              className="data-active:text-sidebar-primary"
                              onClick={() => openFeedback()}
                              tooltip={x.t("nav.feedback")}
                            >
                              <MessageSquare aria-hidden />
                              <span>{x.t("nav.feedback")}</span>
                            </NavButton>
                          </SidebarMenuItem>
                        ) : null}
                        <CommunityLinks />
                        {DevScenariosItem === undefined ? null : (
                          <Suspense fallback={null}>
                            <DevScenariosItem
                              active={screen === "scenarios"}
                              onClick={() => setScreen("scenarios")}
                            />
                          </Suspense>
                        )}
                        <UpdateItem />
                        <SettingsEntry
                          active={screen === "settings"}
                          onClick={() => setScreen("settings")}
                        />
                      </SidebarMenu>
                    </SidebarFooter>
                    {/* No rail on the sidebar's edge: shadcn's looks like a resize
              handle in either state, yet only toggles, which the header's
              sidebar button and its shortcut already do. */}
                  </Sidebar>
                  <SidebarInset className="flex min-h-0 min-w-0 flex-row overflow-hidden">
                    {s.connection._tag !== "ready" ? null : s.queue.sleepAt !== undefined ? (
                      <SleepBar at={s.queue.sleepAt} />
                    ) : (
                      <UpdateBar />
                    )}
                    <TopArea whole>
                      {s.connection._tag !== "ready" ? (
                        <div data-ground="panel" className="flex min-w-0 flex-1 flex-col">
                          <TopStrip />
                          <StartupScreen c={s.connection} />
                        </div>
                      ) : (
                        <PastePaneContext.Provider
                          value={{
                            shows: pasteShows,
                            show: showPaste,
                            hide: hidePaste,
                            slot: thisSlot,
                            form: thisForm,
                            writing: pasteWriting.writing,
                            refused: pasteWriting.refused,
                            setWriting,
                          }}
                        >
                          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                            <Split
                              under={filled}
                              label={sideLabel}
                              large={
                                screen === "library" && at.list !== undefined && item !== undefined
                              }
                              back={x.t("pane.backTo", {
                                screen: x.t(`nav.${screen === "scenarios" ? "queue" : screen}`),
                              })}
                              main={
                                <CrashGuard
                                  part={screen}
                                  // Going to a download changes only the pane: Downloads, and Transcripts,
                                  // stay as they are, scrolled and opened as the person left them.
                                  {...(screen === "queue" || screen === "transcripts"
                                    ? {}
                                    : { at: JSON.stringify(at) })}
                                >
                                  {screen === "queue" ? (
                                    <UncoverCtx.Provider value={uncover}>
                                      <QueueScreen selected={selected} onSelect={select} />
                                    </UncoverCtx.Provider>
                                  ) : screen === "library" ? (
                                    <LibraryScreen list={at.list} />
                                  ) : screen === "profiles" ? (
                                    <ProfilesScreen key={at.profile} at={at.profile} />
                                  ) : screen === "signIns" ? (
                                    <SignInsScreen
                                      key={`${at.site}:${at.search === true}`}
                                      at={at.site}
                                      search={at.search === true}
                                    />
                                  ) : screen === "explore" ? (
                                    <ExploreScreen
                                      downloads={{
                                        selected,
                                        onSelect: select,
                                        side: inPanel ? side : null,
                                        yields: sideShows && !inPanel,
                                        closeOther: () => {
                                          if (edit.shown) edit.close();
                                          closeSide();
                                        },
                                        label: sideLabel,
                                      }}
                                    />
                                  ) : screen === "transcripts" ? (
                                    <TranscriptsScreen
                                      shown={at !== left && sideShows ? at.item : undefined}
                                      list={makesTexts ? at.list : undefined}
                                      open={reads ? at : undefined}
                                      inLibrary={at.inLibrary}
                                    />
                                  ) : screen === "agents" ? (
                                    <AgentsScreen />
                                  ) : screen === "canDo" ? (
                                    <Suspense fallback={null}>
                                      <CanDoPage
                                        // Asked for a feature again, it opens there again.
                                        key={at.feature && `${at.feature} ${visit}`}
                                        at={at.feature}
                                      />
                                    </Suspense>
                                  ) : screen === "coming" ? (
                                    <ComingPage
                                      key={`${at.coming}${at.ask === true ? ` asking ${visit}` : ""}`}
                                      id={at.coming}
                                      ask={at.ask === true}
                                      go={setScreen}
                                    />
                                  ) : screen === "scenarios" && DevScenariosScreen !== undefined ? (
                                    <Suspense fallback={null}>
                                      <DevScenariosScreen />
                                    </Suspense>
                                  ) : (
                                    <SettingsScreen
                                      // Asked for a place in it again, it opens there again.
                                      key={at.settings && `${at.settings} ${visit}`}
                                      at={at.settings}
                                      lines={at.lines}
                                      from={at.from}
                                    />
                                  )}
                                </CrashGuard>
                              }
                              side={inPanel ? null : side}
                            />
                            {makesTexts ? <PlayingOn narrow={small} /> : null}
                          </div>
                        </PastePaneContext.Provider>
                      )}
                    </TopArea>
                  </SidebarInset>
                  <Toasts over={over} />
                  <LibraryTrash />
                  <AskFirst />
                </SidebarProvider>
              </ActionPaneCtx.Provider>
            </NotesPaneCtx.Provider>
          </GoBackPaneCtx.Provider>
        </ImportPaneCtx.Provider>
      </FeedbackCtx.Provider>
    </EditLayerCtx.Provider>
  );
}

/** A button of a toast: its name among the toast's, its label, and what it does. */
type ToastButton = { readonly id: string; readonly label: string; readonly run: () => void };

/**
 * A toast's buttons: Show where what it reports waits elsewhere in the window, Undo where it
 * puts something back, then its actions.
 * Where it names its adds, what their live records offer now, as the core
 * decides (Pause while a task of the add is unended, Resume while it is
 * paused), so a Pause never outlives the downloads it was for until their
 * first snapshot, the ones it was given.
 */
function useToastButtons(t: Toast): ReadonlyArray<ToastButton> {
  const act = useAct();
  const x = useText();
  const actionText = useActionText();
  const live = useAdds(t.adds ?? []);
  const actions =
    live === undefined
      ? t.actions
      : live.flatMap((add) =>
          (add.actions as ReadonlyArray<Action>).filter(
            (a) => a.code === "pause" || a.code === "resume",
          ),
        );
  return [
    ...(t.show ? [{ id: "show", label: x.t("common.show"), run: () => t.show?.() }] : []),
    ...(t.also ? [{ id: "also", label: x.t(t.also.key), run: () => t.also?.run() }] : []),
    ...(t.undo ? [{ id: "undo", label: x.t("common.undo"), run: () => t.undo?.() }] : []),
    ...(actions ?? []).map((a, i) => ({
      id: `${a.code}${i}`,
      // A paste's Download covers every download it started, which a bare Pause doesn't say.
      label:
        a.code === "pause" && t.key === "pastePane.downloading"
          ? x.t("pastePane.pauseThem", {
              count: t.values?.["counted"] === "yes" ? Number(t.values["count"]) : 2,
            })
          : actionText(a),
      run: () => void act(a),
    })),
  ];
}

/** A toast's buttons in the window's own toast; each closes it. */
function ToastButtons({ toast: t }: { toast: Toast }) {
  const buttons = useToastButtons(t);
  return (
    <ToastButtonRow
      buttons={buttons}
      press={(id) => {
        buttons.find((b) => b.id === id)?.run();
        showToast.dismiss(t.id);
      }}
    />
  );
}

/**
 * Takes a toast about downloads away, in a hidden window, once its time is up
 * and they have ended: Sonner's timers wait while a window is hidden, for a
 * person to read what a toast says, which here is over; not one with more to
 * say, such as a link left out. In a window that shows, Sonner's own time stands, which a pointer on the toast holds.
 */
function EndedDownloads({ toast: t, end }: { toast: Toast; end: number }) {
  const s = useStore();
  const live = useAdds(t.adds ?? []);
  const ended =
    live !== undefined &&
    !live.some((add) => add.actions.some((a) => a.code === "pause" || a.code === "resume"));
  const dismiss = useRef(s.dismiss);
  dismiss.current = s.dismiss;
  useEffect(() => {
    if (!ended) return;
    const go = () => {
      if (document.hidden && Date.now() >= end) dismiss.current(t.id);
    };
    const timer = setTimeout(go, Math.max(0, end - Date.now()));
    document.addEventListener("visibilitychange", go);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", go);
    };
  }, [ended, end, t.id]);
  return null;
}

/** A toast's words: its coded heading's, else its key's, a path among its values as every path is shown. */
const toastText = (
  x: ReturnType<typeof useText>,
  t: Toast,
  line: ReturnType<typeof useLineText>,
  /** With a long path whole, for the message's hint; else as `pathInBrief` says it. */
  whole = false,
): string => {
  const inWords = (params: unknown) => {
    const path = (params as { readonly path?: unknown } | undefined)?.path;
    if (typeof path !== "string") return {};
    const short = x.name.homeShort(path);
    const brief = pathInBrief(short);
    return { path: whole && brief !== short ? path : brief };
  };
  if (t.heading) {
    const { params } = t.heading;
    return line(params ? { ...t.heading, params: { ...params, ...inWords(params) } } : t.heading);
  }
  return String(x.t(t.key, { ...t.values, ...inWords(t.values) }));
};

/**
 * Shows the store's toasts, each until its one time is up (`toastDuration`
 * from when it came), longer while the pointer is on it. The store keeps
 * each until it goes, by its close button, a button or its time, wherever it
 * shows, so it can move: over Explore's native page while it shows (`over`),
 * which would hide the window's own, in the layer the desktop app lays
 * there (`LayerToasts`), else as the window's own, through Sonner. A move
 * takes away the other copy and keeps the time left.
 */
function Toasts({ over }: { over: boolean }) {
  const s = useStore();
  const x = useText();
  const line = useLineText();
  const layered = over && s.explore !== undefined;
  // Each toast's end, from when it first came: the one time it keeps.
  const ends = useRef(new Map<number, number>());
  const endOf = useCallback((t: Toast) => {
    const had = ends.current.get(t.id);
    if (had !== undefined) return had;
    const end = Date.now() + toastDuration(t);
    ends.current.set(t.id, end);
    return end;
  }, []);
  // The toasts Sonner shows for the store while it keeps them.
  const onWindow = useRef(new Set<number>());
  const now = useRef(s);
  now.current = s;
  useEffect(() => {
    const ids = new Set(s.toasts.map((t) => t.id));
    for (const id of ends.current.keys()) if (!ids.has(id)) ends.current.delete(id);
    // Gone from the store, or moving to the layer: its copy here goes, unsaid.
    for (const id of onWindow.current)
      if (!ids.has(id) || layered) {
        onWindow.current.delete(id);
        showToast.dismiss(id);
      }
    if (layered) return;
    for (const t of s.toasts) {
      if (onWindow.current.has(t.id)) continue;
      const gone = () => {
        if (onWindow.current.delete(t.id)) now.current.dismiss(t.id);
      };
      const [words, whole] = [toastText(x, t, line), toastText(x, t, line, true)];
      showToast(words === whole ? words : <span title={whole}>{words}</span>, {
        id: t.id,
        description: t.lines?.length ? <SaidLines lines={t.lines} /> : undefined,
        duration: Math.max(1000, endOf(t) - Date.now()),
        closeButton: true,
        action:
          t.actions?.length || t.undo || t.show || t.also ? <ToastButtons toast={t} /> : undefined,
        onDismiss: gone,
        onAutoClose: gone,
      });
      onWindow.current.add(t.id);
    }
  }, [s, x, line, layered, endOf]);
  // The main area's start, beside the sidebar: the place index.css works out.
  const start = x.dir === "rtl" ? "right" : "left";
  // Above whatever sits at the main area's foot, by its height; the layer over Explore's page
  // takes its place from the stack's box, so it rises the same.
  const foot = useMainFootHeight();
  const edge = useMainEdgeWidth();
  const place = {
    [start]: `calc(var(--toast-start) + ${edge}px)`,
    bottom: `calc(${foot}px + 1rem)`,
  };
  const stack = useRef<HTMLDivElement>(null);
  return (
    <>
      <Toaster
        theme={s.prefs.theme}
        position={start === "left" ? "bottom-left" : "bottom-right"}
        offset={place}
        mobileOffset={place}
        dir={x.dir}
        containerAriaLabel={x.t("common.notifications")}
        toastOptions={{ closeButtonAriaLabel: x.t("common.dismiss") }}
      />
      {/* The box the stack may fill, from the window's top to where it sits, as wide as Sonner's toasts (356 px). */}
      <div
        ref={stack}
        aria-hidden
        className="pointer-events-none invisible fixed top-0 w-[356px]"
        style={place}
      />
      {s.toasts.map((t) =>
        t.adds?.length && !t.lines?.length ? (
          <EndedDownloads key={t.id} toast={t} end={endOf(t)} />
        ) : null,
      )}
      {layered ? <LayerToasts explore={s.explore!} stack={stack} endOf={endOf} /> : null}
    </>
  );
}

/** A toast as the layer over Explore's page shows it, once its buttons are known. */
function LayerItem({
  toast: t,
  shown,
}: {
  toast: Toast;
  shown: (id: number, buttons: ReadonlyArray<ToastButton>) => void;
}) {
  const buttons = useToastButtons(t);
  const key = JSON.stringify(buttons.map((b) => [b.id, b.label]));
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `buttons`
  useEffect(() => shown(t.id, buttons), [t.id, key, shown]);
  return null;
}

/**
 * Sends the store's toasts, worded, to the layer over Explore's page, each
 * with its end (`endOf`), with where their stack sits (`stack`'s box, grown
 * by `LAYER_PAD`) and the window's look; a button pressed there runs here,
 * and closes the toast, and a toast that went there leaves the store. The
 * layer empties when this goes.
 */
function LayerToasts({
  explore,
  stack,
  endOf,
}: {
  explore: NonNullable<ReturnType<typeof useStore>["explore"]>;
  stack: React.RefObject<HTMLDivElement | null>;
  endOf: (t: Toast) => number;
}) {
  const s = useStore();
  const x = useText();
  const line = useLineText();
  const [buttons, setButtons] = useState<ReadonlyMap<number, ReadonlyArray<ToastButton>>>(
    new Map(),
  );
  const shown = useCallback(
    (id: number, b: ReadonlyArray<ToastButton>) => setButtons((m) => new Map(m).set(id, b)),
    [],
  );
  const [box, setBox] = useState<string>();
  const any = s.toasts.length > 0;
  // Measured each frame while there are toasts: the sidebar's width moves
  // the stack with no resize to hear.
  useEffect(() => {
    if (!any) return;
    let frame = 0;
    const measure = () => {
      const r = stack.current?.getBoundingClientRect();
      if (r !== undefined)
        setBox(
          JSON.stringify({
            x: r.x - LAYER_PAD,
            y: r.y,
            width: r.width + 2 * LAYER_PAD,
            height: r.height + LAYER_PAD,
          }),
        );
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [any, stack]);
  // Each once its buttons are known, so none shows without them first.
  const items = s.toasts.flatMap((t) => {
    const b = buttons.get(t.id);
    if (b === undefined) return [];
    return {
      id: t.id,
      text: toastText(x, t, line),
      lines: (t.lines ?? []).map((l) => ({
        text: line(l),
        ...(l.names === undefined ? {} : { names: l.names }),
        ...(l.about === undefined ? {} : { about: x.name.homeShort(l.about) }),
      })),
      buttons: b.map(({ id, label }) => ({ id, label })),
      until: endOf(t),
    };
  });
  const glass = useGlass(s.prefs);
  const look = {
    theme: s.prefs.theme,
    lightTheme: s.prefs.lightTheme,
    darkTheme: s.prefs.darkTheme,
    contrast: s.prefs.contrast,
    glass,
    ...(s.prefs.accent === undefined ? {} : { accent: s.prefs.accent }),
    ...(s.prefs.font === undefined ? {} : { font: s.prefs.font }),
    textSize: s.prefs.textSize,
    dir: x.dir,
    zoom: s.prefs.zoom,
    label: x.t("common.notifications"),
    close: x.t("common.dismiss"),
  };
  const sent = JSON.stringify({ items, look });
  const last = useRef<ExploreToasts>(undefined);
  useEffect(() => {
    if (box === undefined) return;
    last.current = {
      ...(JSON.parse(sent) as Omit<ExploreToasts, "bounds">),
      bounds: JSON.parse(box),
    };
    void explore.toasts(last.current);
  }, [explore, sent, box]);
  useEffect(
    () => () => {
      if (last.current !== undefined) void explore.toasts({ ...last.current, items: [] });
    },
    [explore],
  );
  const now = useRef({ s, buttons });
  now.current = { s, buttons };
  useEffect(
    () =>
      explore.onToast((e) => {
        const { s, buttons } = now.current;
        if (e._tag === "press")
          buttons
            .get(e.toast)
            ?.find((b) => b.id === e.button)
            ?.run();
        s.dismiss(e.toast);
      }),
    [explore],
  );
  return (
    <>
      {s.toasts.map((t) => (
        <LayerItem key={t.id} toast={t} shown={shown} />
      ))}
    </>
  );
}

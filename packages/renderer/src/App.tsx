// The window: the sidebar's screens and its Coming group, the screen shown, and the toasts.
// Theme, zoom and direction follow the device's preferences and language.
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
import { Mark } from "@/components/hint";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { Split } from "@/components/split";
import { Bar } from "@/components/task-bits";
import { EditPane } from "@/screens/profiles/EditPane";
import { useEditHost } from "@/screens/profiles/useEditHost";
import { EditLayerCtx } from "@/view/editLayer";
import { MOBILE_BREAKPOINT, useIsMobile } from "@/hooks/use-mobile";
import { type Action, StoreProvider, type Toast, useAdds, useNamedTasks, useStore } from "@/store";
import { useText } from "@/i18n";
import { showLanguage } from "@/lib/i18n";
import { QueueScreen } from "@/screens/queue/QueueScreen";
import { DoneScreen } from "@/screens/done/DoneScreen";
import { ProfilesScreen } from "@/screens/profiles/ProfilesScreen";
import { SettingsScreen } from "@/screens/settings/SettingsScreen";
import { SignInsScreen } from "@/screens/signins/SignInsScreen";
import { ExploreScreen } from "@/screens/explore/ExploreScreen";
import { ScreensNav, SettingsEntry } from "@/screens/nav/ScreensNav";
import { AgentsScreen } from "@/screens/agents/AgentsScreen";
import { ComingPage } from "@/screens/coming/ComingPage";
import { bridge } from "@/live/bridge";
import { Feedback, useFeedbackForm } from "@/screens/feedback/Feedback";
import { UpgradeImport } from "@/screens/upgrade/UpgradeImport";
import { GoBack } from "@/screens/upgrade/GoBack";
import { WhatsNew } from "@/screens/upgrade/WhatsNew";
import { SidebarAsk } from "@/screens/feedback/AskCard";
import { StartupScreen } from "@/screens/startup/StartupScreen";
import { FirstStart, welcomeOf } from "@/screens/firstStart/FirstStart";
import { Gallery } from "@/screens/startup/Gallery";
import { type Came, type Step, TaskDetails } from "@/screens/details/TaskDetails";
import { type PasteShows, PastePaneContext, PastePaneSlot } from "@/screens/queue/pastePane";
import { type Answered, nextAsking, noteAnswered } from "@/view/steps";
import { paneName } from "@/screens/details/paneName";
import { useAct, useActionText } from "@/view/action";
import { PickProvider } from "@/view/pick";
import { bytesText } from "@/view/task";
import { ClaimToasts, SaidLines, toastDuration } from "@/view/said";
import {
  type At,
  FeedbackCtx,
  GoBackPaneCtx,
  GoCtx,
  ImportPaneCtx,
  NotesPaneCtx,
  type Screen,
} from "@/view/nav";
import { useMenu } from "@/useMenu";
import { useZoomKeys } from "@/zoomKeys";
import { paintTheme, rememberShown } from "@/view/theme";
import { paintZoom } from "@/view/zoom";
import { needsYouCount } from "@/view/queueLine";
import { useFinishedUnseen } from "@/view/seen";
import { useCommandKeys } from "@/commands/dispatch";

export function App() {
  // The dev renderer's state gallery: every startup state and the tray menu's.
  if (import.meta.env.DEV && location.hash === "#gallery") return <Gallery />;
  return (
    <StoreProvider>
      <TooltipProvider>
        <PickProvider>
          <Window />
        </PickProvider>
      </TooltipProvider>
    </StoreProvider>
  );
}

function usePrefs() {
  const s = useStore();
  useZoomKeys();
  const { theme, zoom, language } = s.prefs;
  // Only the core's own answer is kept; before it, the store gives the kept one.
  const ready = s.connection._tag === "ready";
  useEffect(() => {
    if (ready) rememberShown({ theme, language, zoom });
  }, [theme, language, zoom, ready]);
  useEffect(() => paintTheme(theme), [theme]);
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
  // Toasts rise above the footer, with no sidebar beside them.
  const where = {
    "--toast-start": "1rem",
    "--toast-bottom": "calc(var(--spacing) * 12 + 1rem)",
  } as CSSProperties;
  return (
    <div className="h-screen" style={where}>
      {children}
      <Toasts held={false} />
    </div>
  );
}

/**
 * The queue's one figure: what is left and about how long, while anything
 * runs.  Its words are the downloads' sizes; its bar how far the work is,
 * merges and conversions counted (`share`).
 */
function QueueFigure() {
  const s = useStore();
  const x = useText();
  const p = s.queue.progress;
  if (!p) return null;
  const known = p.done !== undefined && p.total !== undefined && p.total > 0;
  const text = known
    ? x.t(p.eta ? "nav.figureEta" : "nav.figure", {
        done: x.bytes(p.done!),
        total: bytesText(x, p.total!, p.estimate === true),
        eta: p.eta ? x.due(p.eta) : "",
      })
    : x.t("nav.figureUnknown");
  const bar = known ? (
    <Bar
      ratio={p.share ?? p.done! / p.total!}
      tone={s.queue.want === "paused" ? "paused" : "running"}
      label={x.t("nav.figureLabel")}
    />
  ) : null;
  return (
    <>
      <div className="flex flex-col gap-1.5 px-2 pb-1 group-data-[collapsible=icon]:hidden">
        <span className="text-xs text-muted-foreground tabular-nums">{text}</span>
        {bar}
      </div>
      {/* Collapsed, the bar alone, its words in its hint. */}
      <Mark
        hint={text}
        side="inline-end"
        className="hidden px-1 py-2 group-data-[collapsible=icon]:block"
      >
        {bar ?? <Spinner className="mx-auto size-3.5 text-muted-foreground" aria-hidden />}
      </Mark>
    </>
  );
}

function Window() {
  useCommandKeys();
  const [screen, setScreen] = useState<Screen>("queue");
  const [at, setAt] = useState<At>({});
  const go = (to: Screen, where: At = {}) => {
    setAt(where);
    setScreen(to);
  };
  // Whether Explore's toolbar says the toasts (ClaimToasts).
  const [claimed, setClaimed] = useState(false);
  const s = useStore();
  // First start covers the whole window while this device's `welcome` notice
  // stands; See what's new at its end opens What's new beside the queue.
  const first = s.connection._tag === "ready" ? welcomeOf(s.device) : undefined;
  const [news, setNews] = useState(false);
  if (first !== undefined)
    return (
      <FirstStartWindow>
        <FirstStart notice={first.notice} welcome={first.welcome} onWhatsNew={setNews} />
      </FirstStartWindow>
    );
  return (
    <GoCtx.Provider value={go}>
      <ClaimToasts.Provider value={setClaimed}>
        <Frame screen={screen} at={at} setScreen={go} claimed={claimed} notes={news} />
      </ClaimToasts.Provider>
    </GoCtx.Provider>
  );
}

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
  setScreen,
  claimed,
  notes,
}: {
  screen: Screen;
  at: At;
  setScreen: (s: Screen, at?: At) => void;
  claimed: boolean;
  /** What's new opens with the window. */
  notes: boolean;
}) {
  const s = useStore();
  const x = useText();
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
  const [pasteWriting, setPasteWriting] = useState(false);
  const [thisSlot, setThisSlot] = useState<HTMLElement | null>(null);
  const [thisForm, setThisForm] = useState({ page: false, back: "" });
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
  const openFeedback = useCallback(() => {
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
      setFeedbackOpen(true);
    });
  }, [hold]);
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
        setGoBackOpen(true);
      },
    }),
    [goBackOpen],
  );
  // The editor of a profile or your defaults covers the side pane, whatever it shows, which
  // stays as it is under it; anything that takes the side pane after the editor opened ends it.
  const paneNow = `${screen}|${selected ?? ""}|${pasteShows ?? ""}|${feedbackOpen}|${importOpen}|${goBackOpen}|${notesOpen}`;
  const paneAtOpen = useRef(paneNow);
  const edit = useEditHost(() => {
    paneAtOpen.current = paneNow;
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
  // Opening a task outside the steps leaves them.
  const select = (id: string | undefined, through?: ReadonlyArray<string>) => {
    if (id !== undefined) {
      setPasteShows(undefined);
      setFeedbackOpen(false);
      setImportOpen(false);
      setGoBackOpen(false);
      setNotesOpen(false);
    }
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
  // Answered: the next still asking, after this one and then from the start;
  // with none left, the details stay on this download. A download not
  // opened among a paste's questions answers like that only when it is a list,
  // whose task is still in the queue; a video leaves for Done, so its pane
  // closes with its answer.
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
  const [open, setOpen] = useState(() => window.innerWidth >= MOBILE_BREAKPOINT && sidebarOpen());
  useEffect(() => setOpen(small ? false : sidebarOpen()), [small]);
  const unseen = useFinishedUnseen(screen === "done");

  return (
    <EditLayerCtx.Provider value={edit.open}>
      <FeedbackCtx.Provider value={feedbackPane}>
        <ImportPaneCtx.Provider value={importPane}>
          <GoBackPaneCtx.Provider value={goBackPane}>
            <NotesPaneCtx.Provider value={notesPane}>
              <SidebarProvider
                noSheet
                className="h-svh"
                open={open}
                onOpenChange={(o) => {
                  setOpen(o);
                  keepSidebar(o);
                }}
                style={{ "--sidebar-width": "12.5rem" } as React.CSSProperties}
              >
                <Sidebar
                  side={x.dir === "rtl" ? "right" : "left"}
                  collapsible="icon"
                  role="navigation"
                  aria-label={x.t("app.name")}
                >
                  <ScreensNav
                    screen={screen}
                    at={at}
                    go={setScreen}
                    needs={needsYouCount(s.queue)}
                    unseen={unseen}
                  />
                  <SidebarFooter>
                    <SidebarSeparator />
                    <QueueFigure />
                    <SidebarAsk />
                    <SidebarMenu>
                      {offered ? (
                        <SidebarMenuItem>
                          <NavButton
                            isActive={feedbackOpen}
                            className="data-active:text-sidebar-primary"
                            onClick={openFeedback}
                            tooltip={x.t("nav.feedback")}
                          >
                            <MessageSquare aria-hidden />
                            <span>{x.t("nav.feedback")}</span>
                          </NavButton>
                        </SidebarMenuItem>
                      ) : null}
                      {DevScenariosItem === undefined ? null : (
                        <Suspense fallback={null}>
                          <DevScenariosItem
                            active={screen === "scenarios"}
                            onClick={() => setScreen("scenarios")}
                          />
                        </Suspense>
                      )}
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
                  {s.connection._tag !== "ready" ? (
                    <StartupScreen c={s.connection} />
                  ) : (
                    <PastePaneContext.Provider
                      value={{
                        shows: pasteShows,
                        show: showPaste,
                        hide: hidePaste,
                        slot: thisSlot,
                        form: thisForm,
                        writing: pasteWriting,
                        setWriting: setPasteWriting,
                      }}
                    >
                      <Split
                        label={
                          edit.shown
                            ? x.t("profiles.editLabel")
                            : feedbackOpen
                              ? x.t("feedback.title")
                              : importOpen
                                ? x.t("upgradeImport.title")
                                : goBackOpen
                                  ? x.t("goBack.title")
                                  : notesOpen
                                    ? x.t("whatsNew.title")
                                    : !picked && pasteShows
                                      ? x.t(
                                          pasteShows === "several"
                                            ? "several.title"
                                            : pasteShows === "paste"
                                              ? "pastePane.label"
                                              : "add.choicesLabel",
                                        )
                                      : picked && paneName(picked)
                                        ? x.t(paneName(picked)!.key, paneName(picked)!.values)
                                        : x.t("details.label")
                        }
                        back={x.t("pane.backTo", {
                          screen: x.t(`nav.${screen === "scenarios" ? "queue" : screen}`),
                        })}
                        main={
                          <CrashGuard part={screen} at={JSON.stringify(at)}>
                            {screen === "queue" ? (
                              <QueueScreen
                                selected={selected}
                                onSelect={select}
                                finished={unseen}
                              />
                            ) : screen === "done" ? (
                              <DoneScreen selected={selected} onSelect={select} />
                            ) : screen === "profiles" ? (
                              <ProfilesScreen key={at.profile} at={at.profile} />
                            ) : screen === "signIns" ? (
                              <SignInsScreen />
                            ) : screen === "explore" ? (
                              <ExploreScreen />
                            ) : screen === "agents" ? (
                              <AgentsScreen />
                            ) : screen === "coming" ? (
                              <ComingPage
                                key={`${at.coming}${at.ask === true ? " asking" : ""}`}
                                id={at.coming}
                                ask={at.ask === true}
                                go={setScreen}
                              />
                            ) : screen === "scenarios" && DevScenariosScreen !== undefined ? (
                              <Suspense fallback={null}>
                                <DevScenariosScreen />
                              </Suspense>
                            ) : (
                              <SettingsScreen key={at.settings} at={at.settings} />
                            )}
                          </CrashGuard>
                        }
                        side={
                          !edit.shown &&
                          !feedbackOpen &&
                          !importOpen &&
                          !goBackOpen &&
                          !notesOpen &&
                          !picked &&
                          !(pasteShows && screen === "queue") ? null : (
                            <>
                              {/* Under the editor, the pane it covers stays as it is, out of reach. */}
                              <div
                                className={edit.shown ? "hidden" : "contents"}
                                inert={edit.shown !== undefined}
                              >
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
                                            : picked
                                              ? "pane:details"
                                              : "pane:paste"
                                  }
                                  {...(picked ? { at: picked.ref.id } : {})}
                                  feedback={!feedbackOpen}
                                  close={() => {
                                    setFeedbackOpen(false);
                                    setImportOpen(false);
                                    setGoBackOpen(false);
                                    setNotesOpen(false);
                                    setPasteShows(undefined);
                                    select(undefined);
                                  }}
                                >
                                  {feedbackOpen ? (
                                    <Feedback form={form} onClose={() => setFeedbackOpen(false)} />
                                  ) : importOpen ? (
                                    <UpgradeImport onClose={() => setImportOpen(false)} />
                                  ) : goBackOpen ? (
                                    <GoBack onClose={() => setGoBackOpen(false)} />
                                  ) : notesOpen ? (
                                    <WhatsNew onClose={() => setNotesOpen(false)} />
                                  ) : picked ? (
                                    <TaskDetails
                                      key={picked.ref.id}
                                      t={picked}
                                      onClose={() => select(undefined)}
                                      step={step}
                                      onAnswered={answered}
                                      came={steps?.came}
                                    />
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
                          )
                        }
                      />
                    </PastePaneContext.Provider>
                  )}
                </SidebarInset>
                <Toasts held={claimed} />
              </SidebarProvider>
            </NotesPaneCtx.Provider>
          </GoBackPaneCtx.Provider>
        </ImportPaneCtx.Provider>
      </FeedbackCtx.Provider>
    </EditLayerCtx.Provider>
  );
}

/**
 * A toast's actions. Where it names its adds, what their live records offer
 * now, as the core decides (Pause while a task of the add is unended, Resume
 * while it is paused), so a Pause never outlives the downloads it was for
 * until their first snapshot, the ones it was given.
 */
function ToastActions({ toast: t }: { toast: Toast }) {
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
  return (
    <>
      {actions?.map((a, i) => (
        <Button
          key={`${a.code}${i}`}
          size="xs"
          variant="outline"
          onClick={() => {
            void act(a);
            showToast.dismiss(t.id);
          }}
        >
          {/* A paste's Download covers every download it started, which a bare Pause doesn't say. */}
          {a.code === "pause" && t.key === "pastePane.downloading"
            ? x.t("pastePane.pauseThem", {
                count: t.values?.["counted"] === "yes" ? Number(t.values["count"]) : 2,
              })
            : actionText(a)}
        </Button>
      ))}
    </>
  );
}

/**
 * Hands each of the store's toasts to Sonner, which shows it as long as
 * `toastDuration` says, and drops it from the store. `held`: Explore's
 * toolbar has claimed them, since a toast would cover its page.
 */
function Toasts({ held }: { held: boolean }) {
  const s = useStore();
  const x = useText();
  useEffect(() => {
    if (held) return;
    for (const t of s.toasts) {
      showToast(String(x.t(t.key, t.values ?? {})), {
        id: t.id,
        description: t.lines?.length ? <SaidLines lines={t.lines} /> : undefined,
        duration: toastDuration(t),
        closeButton: true,
        action:
          t.actions?.length || t.undo ? (
            <span className="ms-auto flex gap-1">
              {t.undo ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    t.undo?.();
                    showToast.dismiss(t.id);
                  }}
                >
                  {x.t("common.undo")}
                </Button>
              ) : null}
              <ToastActions toast={t} />
            </span>
          ) : undefined,
      });
      s.dismiss(t.id);
    }
  }, [s, x, held]);
  // The main area's start, beside the sidebar: the place index.css works out.
  const start = x.dir === "rtl" ? "right" : "left";
  const place = { [start]: "var(--toast-start)", bottom: "var(--toast-bottom)" };
  return (
    <Toaster
      theme={s.prefs.theme}
      position={start === "left" ? "bottom-left" : "bottom-right"}
      offset={place}
      mobileOffset={place}
      dir={x.dir}
      containerAriaLabel={x.t("common.notifications")}
      toastOptions={{ closeButtonAriaLabel: x.t("common.dismiss") }}
    />
  );
}

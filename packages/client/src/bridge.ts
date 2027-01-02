// The desktop app's shell as its preload hands it to the renderer's window
// (`window.arroxyShell`, packages/shell/src/preload.cjs, answered by the
// shell's main process). This is the bridge between the shell and its own
// window, never the contract: only `prover` and `endpoint` lead to the
// core. Nothing of Electron's in it, so the renderer can import it. A
// window in a browser has no bridge at all.
import type { Hotkey } from "@arroxy/contract/writes";
import type { ExploreBridge } from "./explore.ts";
import type { Prover } from "./session.ts";
import type { Endpoint } from "./websocket.ts";

/**
 * Why an install has no `arroxy` command: run from a `checkout`, whose CLI
 * runs on plain Node; the `portable` build or an `appimage`, whose
 * binary lives in a mount that ends with it; `sandboxed` in a Flatpak or a
 * Snap, whose paths and shell aren't the user's; `not_moved`, run from its
 * disk image or where macOS translocated it, a path that ends with this
 * run; or a `data_folder` other than this user's, which the command's CLI
 * never reaches.
 */
export type CommandUnsupported =
  | "checkout"
  | "portable"
  | "appimage"
  | "sandboxed"
  | "not_moved"
  | "data_folder";

/**
 * Whether a new terminal runs this app's `arroxy` command:
 * `installed` at `where`; `off_path`, written at `where` in a folder no new
 * terminal searches; `elsewhere`, when a terminal finds another `arroxy`
 * first, which an installer or the user put at `where` and this app leaves
 * alone; `by_package`, when a terminal finds this app's own command at
 * `where` as its package put it there, such as Homebrew's link to the macOS
 * bundle's, which uninstalling the package takes away; `unknown` when the
 * app can't learn a new terminal's PATH (`where`: this app's command, if it
 * wrote one); `removed` by the user, so no start adds it back, when no
 * terminal finds a package's or another's `arroxy` first, which shows as
 * `by_package` or `elsewhere` whatever the user chose; `missing`
 * when none is there, such as one someone deleted; `unsupported` where this
 * install has none.
 *
 * Install puts it where a new terminal looks, or tries again where it sits
 * off the PATH; Remove takes this app's own away until the user's next
 * Install. So Install changes `removed`, `missing`, `off_path` and an
 * `unknown` with no `where`; Remove changes `installed`, `off_path`, an
 * `unknown` at a `where`, and a `by_package` or `elsewhere` with `left`:
 * this app's own command, from an earlier install, which the first one
 * shadows.  Remove takes that one away with the lines this app added to the
 * shell's startup file, leaving the same tag without `left`.  The window
 * offers neither for any other `elsewhere`, which isn't this app's,
 * `by_package`, which is its package's, nor `unsupported`.
 */
export type CommandState =
  | { readonly _tag: "installed"; readonly where: string }
  | { readonly _tag: "off_path"; readonly where: string }
  | { readonly _tag: "elsewhere"; readonly where: string; readonly left?: string }
  | { readonly _tag: "by_package"; readonly where: string; readonly left?: string }
  | { readonly _tag: "unknown"; readonly where?: string }
  | { readonly _tag: "removed" }
  | { readonly _tag: "missing" }
  | { readonly _tag: "unsupported"; readonly reason: CommandUnsupported };

/**
 * How an agent host starts Arroxy's MCP server on this computer
 * (`@arroxy/os/hostCommand`): `config`, the entry for the host's MCP
 * servers as JSON to paste; `line`, the same command as a terminal line
 * for a host that asks for one, which needs the variables in `env` set
 * too; or `unsupported` where no host could keep a command for this
 * install, the `portable` build, or an app `not_moved` from its disk image.
 */
export type AgentHost =
  | {
      readonly _tag: "runs";
      readonly config: string;
      readonly line: string;
      readonly env: Readonly<Record<string, string>>;
      // What a person pastes into a coding agent for it to add the server
      // to its own settings, in English, which `arroxy agents prompt` prints.
      readonly prompt: string;
      // Whether a new terminal runs this app's `arroxy` command by name
      // (`CommandState`'s `installed` or `by_package`), so a coding agent
      // can be given the fixed line that has it run `arroxy agents prompt`.
      readonly onPath: boolean;
      // The apps `addTo` adds it to on this computer.
      readonly apps: ReadonlyArray<AgentApp>;
    }
  | { readonly _tag: "unsupported"; readonly reason: "portable" | "not_moved" };

/**
 * An agent host Arroxy is added to in one click: Claude Desktop by an
 * install file it opens, Grok Build (id `cursor`), VS Code, VSCodium, LM Studio
 * and Kiro by a link.
 */
export type AgentApp = "claude" | "cursor" | "vscode" | "vscodium" | "lmstudio" | "kiro";

/**
 * Adding Arroxy to an agent app: `opened`, the app was opened at its own
 * prompt, which asks the person before it adds the server; `no_app`,
 * nothing on this computer opened it, as when the app isn't installed, so
 * nothing takes its links; `unsupported`, as `AgentHost`'s.  Kiro's link is
 * a web page on kiro.dev that opens Kiro, so it is `opened` whenever a
 * browser opened, and `no_app` only where no browser takes web links; the
 * page offers a retry.
 */
export type AddedTo =
  | { readonly _tag: "opened" }
  | { readonly _tag: "no_app" }
  | { readonly _tag: "unsupported"; readonly reason: "portable" | "not_moved" };

/**
 * Why Force stop couldn't end the core, for the user to end it by hand:
 * the lock can't be read or the folder has no discovery file, with nothing
 * killed and no process to name; process `pid` is no longer that daemon or
 * the OS refused to kill it, with nothing killed; or `still_held`, `pid`
 * killed but the folder still held after it.
 */
export type NotKilled =
  | { readonly _tag: "not_killed"; readonly reason: "lock_unreadable" | "no_discovery" }
  | {
      readonly _tag: "not_killed";
      readonly reason: "not_daemon" | "kill_refused" | "still_held";
      readonly pid: number;
    };

/**
 * Where the person lets a login start Arroxy again once they switched it off
 * in the system: only in the `system`'s own settings, or by turning the
 * `setting` off and on as well.
 */
export type LoginOff = "system" | "setting";

/**
 * The device's global shortcut, Download the copied link, as the app holds
 * it with the OS: `registered` and working; `taken`, refused by the OS, as
 * when another app holds those keys, until other keys, or none, come
 * between; or `off`, while the preferences turn it off, before the app
 * has read them, or while it has no session with its core.  On a Wayland
 * session the OS asks the user, so the app binds only after the user's act:
 * `unasked` until then, `refused` when the portal turned the keys down,
 * and `unavailable` where the session can't give an app a shortcut for
 * every app: `no_portal`, a Wayland session with no portal, or `xwayland`,
 * the app running as an X11 app on one, whether or not the preferences want
 * keys; `xwayland_kde` is that on Plasma 6, and `xwayland_kde5` on Plasma 5.27,
 * with its System Settings hiding the keys from X11 apps, which the user can
 * change (the two pages have other labels).  `needs_modifier`: on Plasma 5.27
 * showing X11 apps keys only with a modifier held, the keys are a function key
 * alone, which can't work from every app; other keys can.  `unreadable`: the
 * preferences turn on keys this app can't use whole, as a newer core may
 * allow, so it holds none.  `keys` are the device record's own, as the core
 * stores them, so the window can tell a state that is about the keys it
 * shows.
 */
export type HotkeyState =
  | {
      readonly _tag: "registered" | "taken" | "unasked" | "refused" | "needs_modifier";
      readonly keys: typeof Hotkey.strict.Type;
    }
  | {
      readonly _tag: "unavailable";
      readonly reason: "no_portal" | "xwayland" | "xwayland_kde" | "xwayland_kde5";
    }
  | { readonly _tag: "off" | "unreadable" };

/**
 * What the system had the app open: a magnet link, or a torrent file by its
 * name, whose bytes come with it, or why they don't.
 */
export type FromOutside =
  | { readonly _tag: "link"; readonly link: string }
  | { readonly _tag: "file"; readonly name: string; readonly bytes: Uint8Array }
  | { readonly _tag: "file"; readonly name: string; readonly why: "too_big" | "unread" };
/** One of them as the window's page gets it, by an id it answers `done` with; or that more came than may wait. */
export type Handed = {
  readonly id: string;
  readonly given: FromOutside | { readonly _tag: "too_many" };
};

/** What of torrents a system opens in an app: magnet links and torrent files. */
export type OpensKind = "magnet" | "torrent";

/**
 * Whether the system opens one kind in Arroxy, and how that changes: a
 * `switch` Arroxy turns itself, off giving them `back` to the app that had
 * them, or else to one macOS picks; `choose`, in the system's own settings, which
 * the app opens; `by_hand`, as only the person can, in Finder or the
 * desktop's settings, and nothing tells how it stands; or `unsupported`: as a
 * login can't start this install (`LoginUnsupported`), the `portable` build,
 * which would leave its name behind, `no_entry`, with no app-menu entry that
 * hands Arroxy a link, or `no_list`, as the person's own list of such choices
 * can't be read.
 */
export type Opens =
  | { readonly _tag: "switch"; readonly on: boolean; readonly back: boolean }
  | { readonly _tag: "choose"; readonly on: boolean }
  | { readonly _tag: "by_hand"; readonly where: "finder" | "desktop" }
  | {
      readonly _tag: "unsupported";
      readonly reason:
        | "checkout"
        | "not_moved"
        | "data_folder"
        | "portable"
        | "no_entry"
        | "no_list";
    };

/** An answer the app's question about its core offers. */
export type AppAnswer = "restart" | "force_stop" | "quit";

/**
 * The question the app asks about its core while it has none (a start
 * that failed, a core that doesn't answer or one that died), as its native
 * dialog asks it: `answers`, the way on first, and `notKilled`, why the
 * Force stop before it couldn't end the core. Each `ask` has an `id` of its
 * own, larger than any before it, so an answer given to one question never
 * counts for the next.
 */
export type AppQuestion = {
  readonly id: number;
  readonly answers: ReadonlyArray<AppAnswer>;
  readonly notKilled?: NotKilled;
};

/**
 * What the window's Restart or Force stop led to: a core `restarting`, the
 * core `running` (or starting), with nothing to restart, or Force stop
 * `not_killed`, the question staying open.
 */
export type AppResult = { readonly _tag: "restarting" } | { readonly _tag: "running" } | NotKilled;

/**
 * What the shell's preload exposes. Each verb that reaches the main process
 * rejects with the main process's reason alone, as an `Error` whose message
 * is that reason.
 */
export type ShellBridge = {
  readonly prover: Prover;
  /** Where the daemon listens for this window now, after the latest hello. */
  readonly endpoint: () => Promise<Endpoint>;
  /** Whether the app runs translated (`runsTranslated`), which the window's waits for the core follow. */
  readonly translated: () => Promise<boolean>;
  /**
   * The `arroxy` command on the PATH: how it stands, and Install and
   * Remove, each answering how it stands after; and how an agent host
   * starts the MCP server, by this command where a terminal finds it, and
   * adding it to one.
   */
  readonly command: {
    readonly state: () => Promise<CommandState>;
    readonly install: () => Promise<CommandState>;
    readonly remove: () => Promise<CommandState>;
    readonly host: () => Promise<AgentHost>;
    readonly addTo: (app: AgentApp) => Promise<AddedTo>;
  };
  /**
   * Restart to update (see docs/adr/0011-every-request-on-the-users-route.md): has the core download the offered release
   * unless its copy is down, which may take a while, then installs it and
   * restarts the app, after Quit's question; rejects with why it couldn't,
   * such as an app that isn't an installed package.
   */
  readonly update: { readonly install: () => Promise<void> };
  /**
   * The app's own Restart, Force stop and Quit, for the window's startup
   * screen, which offers the open question's answers: each answers the
   * question the app is asking about its core in a native dialog, which the
   * answer closes. A Force stop that can't end the core answers it too, and
   * the app asks again with why. A Restart or Force stop of a question no
   * longer open, or with none open, is a click that came late: it answers
   * `running` while the app has a session with its core, and does nothing.
   * With no question open, `quit` is the app's Quit, which first asks what
   * stopping cuts short.
   */
  readonly app: {
    /** The question open now, if any. */
    readonly question: () => Promise<AppQuestion | undefined>;
    /** Calls `f` each time a question opens or closes; answers a function that stops it. */
    readonly on: (f: (question: AppQuestion | undefined) => void) => () => void;
    /**
     * Restart and Force stop answer `question`, by its `id`, or the one open
     * now when none is named; Quit answers whichever is open now.
     */
    readonly restart: (question?: number) => Promise<AppResult>;
    readonly forceStop: (question?: number) => Promise<AppResult>;
    readonly quit: (question?: number) => Promise<void>;
  };
  /**
   * Paths picked in a native dialog on the core's computer, which opens at
   * `at` where given; none when the user cancels.
   */
  readonly pick: (
    need: "folder" | "file" | "files",
    title: string,
    at?: string,
  ) => Promise<ReadonlyArray<string>>;
  /** Shows a file or folder in the file manager; a network path is never looked up. */
  readonly reveal: (file: string) => Promise<"shown" | "missing" | "refused">;
  /** Shows the log's file in the file manager, or, once a person deleted it, the folder that is left. */
  readonly showLogs: () => Promise<void>;
  /**
   * Opens a terminal that runs the core's offered install of `tool`;
   * false when no terminal could start; rejects when the core offers none now.
   */
  readonly installTool: (tool: string) => Promise<boolean>;
  /** Start at login as the system holds it, for Settings beside its switch. */
  readonly login: {
    /**
     * Set while the setting is on but the person switched Arroxy off in the
     * system, as Task Manager, System Settings or the desktop's startup
     * settings do.  Nothing tells the app of such a change: read it again
     * when the person comes back to the window.
     */
    readonly switchedOff: () => Promise<LoginOff | undefined>;
    /** Calls `f` each time the app applied the setting; answers a function that stops it. */
    readonly on: (f: () => void) => () => void;
  };
  /** The device's global shortcut, for Settings beside its keys. */
  readonly hotkey: {
    /** How it stands now. */
    readonly state: () => Promise<HotkeyState>;
    /**
     * Calls `f` each time it changes; answers a function that stops it.
     * Listen before reading `state`, or a change between the two is missed.
     */
    readonly on: (f: (state: HotkeyState) => void) => () => void;
    /**
     * While `paused`, as Settings records new keys, the app lets go of the
     * shortcut's keys, so a press of them reaches the window rather than
     * firing; how the shortcut stands reads as before.  A reload of the
     * window ends the pause too.
     */
    readonly pause: (paused: boolean) => Promise<void>;
    /**
     * The user's act of asking for the shortcut, turning it on or trying it:
     * behind a Wayland portal, which may show its own consent dialog, it is
     * what first binds the keys; refused keys are asked again.  Answers how
     * it stands after.
     */
    readonly ask: () => Promise<HotkeyState>;
    /**
     * While `trying` (the first-start wizard's Try it), a press of the
     * shortcut reaches `caught` and adds nothing; asks as `ask` does.
     * Leave it on Not now, any close and any step change.  Answers how the
     * shortcut stands after.
     */
    readonly tryIt: (trying: boolean) => Promise<HotkeyState>;
    /** Calls `f` on each press caught while trying; answers a function that stops it. */
    readonly caught: (f: () => void) => () => void;
  };
  /**
   * Notifications as the OS asks permission for them, where it does:
   * Electron can't read the permission, so `test` shows one notification
   * (macOS asks on the first) and the person looks for it.
   */
  readonly notifications: {
    /** Shows one test notification. */
    readonly test: () => Promise<void>;
    /**
     * Opens the OS's notification settings; false where the OS has no such
     * pane for the app to open (Windows and Linux ask no permission).
     */
    readonly openSettings: () => Promise<boolean>;
  };
  /**
   * Says whether the page's own player plays a video, not while it is
   * paused, so the computer stays awake meanwhile.  A reload of the window
   * says it plays none.
   */
  readonly playing: (plays: boolean) => Promise<void>;
  /** The clipboard watch, while the device's preference has it on. */
  readonly clipboard: {
    /**
     * Calls `f` with the links of each new copy that is nothing but links,
     * read as the app's window gains focus; a copy read before the page
     * first listened comes as it does.  Every listener on the page hears
     * each copy once, until the watch turns on again; answers a function
     * that stops it.
     */
    readonly on: (f: (links: ReadonlyArray<string>) => void) => () => void;
  };
  /** What the system has the app open, such as a magnet link clicked in a browser. */
  readonly outside: {
    /**
     * Calls `f` with each, in order; what the person wasn't asked about yet
     * comes again to a page that loads anew.  Answers a function that stops it.
     */
    readonly on: (f: (one: Handed) => void) => () => void;
    /** The person was asked about that one. */
    readonly done: (id: string) => Promise<void>;
  };
  /**
   * Whether the system opens magnet links and torrent files in Arroxy, which
   * only the person asks for.  Nothing tells the app of a change made in the
   * system: read it again when the person comes back to the window.
   */
  readonly opens: {
    readonly state: () => Promise<{ readonly [K in OpensKind]: Opens }>;
    /** Turns a `switch`; answers how it stands after, as the system may ask the person or keep another app. */
    readonly set: (kind: OpensKind, on: boolean) => Promise<Opens>;
    /** Opens the system's page where the person chooses. */
    readonly choose: () => Promise<void>;
  };
  /**
   * The versions of the Electron, Chromium and Node the app runs on, for
   * About; the app's own is the contract's `APP_VERSION`.
   */
  readonly versions: () => Promise<{
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  }>;
  /**
   * Why no graphics card draws the app's windows, in words for a log; undefined
   * when one does. The window draws glass and a sky only on a card.
   */
  readonly noGraphics: () => Promise<string | undefined>;
  /**
   * The app menu's items that show a place in the window (menu.ts): About
   * goes to `about`, Settings… to `settings`, Help's Feedback to `feedback`,
   * Help's What's new to `notes`; answers a function that stops listening.
   */
  readonly menu: {
    readonly on: (f: (go: "about" | "settings" | "feedback" | "notes") => void) => () => void;
  };
  /** Whether this desktop shows the tray icon; where it doesn't, closing the window quits. */
  readonly tray: () => Promise<boolean>;
  /**
   * The app window as it shows now, a PNG, for a feedback report's
   * screenshot: the window's own page, never the screen, kept in memory;
   * undefined when it shows nothing.  Absent where the app is no shell.
   */
  readonly captureWindow: () => Promise<Uint8Array | undefined>;
  /** The path of a file dropped on the window; "" for one with no path on disk. */
  readonly pathOf: (file: File) => string;
  readonly explore: ExploreBridge;
};

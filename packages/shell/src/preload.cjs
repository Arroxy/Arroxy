// The renderer window's preload: hands the page a prover (the client root's
// `Prover`, packages/client/src/session.ts), the daemon's endpoint and the
// shell's own verbs, all answered by the shell's main process, which checks
// the daemon's proof itself, so the token never enters the page
// (ARCHITECTURE.md, Security, "A browser runs the same handshake").
// It goes only on the renderer's window, never on Explore's views.
// Sandboxed preloads load no modules and no TypeScript: plain CommonJS,
// checked against the client root's `ShellBridge`.
// @ts-check
/** @import { ShellBridge } from "@arroxy/client/bridge" */
/** @import { Channels, Told } from "./window.ts" */

const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Calls `f` with each payload the main process sends on `channel`
// (window.ts, `Told`), answering a function that stops it.
/** @type {<C extends keyof Told>(channel: C, f: (payload: Told[C]) => void) => () => void} */
const listen = (channel, f) => {
  /** @param {unknown} _e @param {any} payload */
  const heard = (_e, payload) => f(payload);
  ipcRenderer.on(channel, heard);
  return () => ipcRenderer.removeListener(channel, heard);
};

// Electron rejects an invoke with the main process's error inside its own
// words ("Error invoking remote method '<channel>': Error: <reason>"); the
// page gets the reason alone, so Electron's wording never leaves the shell.
// Typed by the channel's member: for a channel of several, the one its
// first argument names.
/**
 * @type {<C extends keyof Channels, A extends Parameters<Channels[C]>>(
 *   channel: C, ...args: A
 * ) => ReturnType<Extract<Channels[C], (...a: A) => unknown>>}
 */
const invoke = (channel, ...args) =>
  // `ipcRenderer.invoke` answers `any`; the channel's member types it.
  /** @type {any} */ (
    ipcRenderer.invoke(channel, ...args).catch((e) => {
      const message = e instanceof Error ? e.message : String(e);
      const reason = /^Error invoking remote method '[^']*': (?:\w*Error: )?([\s\S]*)$/.exec(
        message,
      );
      throw new Error(reason?.[1] ?? message);
    })
  );

/** @satisfies {ShellBridge} */
const arroxyShell = {
  prover: {
    kinds: ["token_hmac"],
    prove: (proof) => invoke("arroxy:prove", proof),
  },
  // Where the daemon listens for this window now: it follows the latest
  // hello, so a window reconnects after the daemon restarts.
  endpoint: () => invoke("arroxy:endpoint"),
  translated: () => invoke("arroxy:translated"),
  // The `arroxy` command on the PATH, for Settings: how it stands
  // (the shell's `CommandState`), and the user's Install and Remove, each
  // answering how it stands after; and how an agent host starts the MCP
  // server (`AgentHost`), and adding it to one.
  command: {
    state: () => invoke("arroxy:command", "state"),
    install: () => invoke("arroxy:command", "install"),
    remove: () => invoke("arroxy:command", "remove"),
    host: () => invoke("arroxy:command", "host"),
    addTo: (app) => invoke("arroxy:command", "addTo", app),
  },
  // The app's own update (updater.ts), for Restart to update:
  // `install` has the core download the offered release unless its copy is
  // down, and once the updater has it, Quit's question (what stopping
  // costs) and the restart follow; it rejects with why it couldn't.  Where
  // the download stands is on the core's queue record, as every client
  // reads it.  An app that isn't an installed package refuses.
  update: {
    install: () => invoke("arroxy:update"),
  },
  // The app's question about its core and its Restart, Force stop and
  // Quit, for the window's startup screen (client/src/bridge.ts,
  // `ShellBridge`'s `app`): `question` is the one open now, and `on` hears
  // each open and close, answering a function that stops listening; each
  // verb names the question it answers.
  app: {
    question: () => invoke("arroxy:app", "question"),
    on: (f) => listen("arroxy:app-question", f),
    restart: (question) => invoke("arroxy:app", "restart", question),
    forceStop: (question) => invoke("arroxy:app", "forceStop", question),
    quit: (question) => invoke("arroxy:app", "quit", question),
  },
  // Native dialogs (dialogs.ts): a folder (`"folder"`), a file (`"file"`)
  // or files (`"files"`) picked on this computer, the core's, in a dialog
  // that opens at `at` where given, as absolute paths, none when the user
  // cancels; a file or folder shown in the
  // system's file manager, answering `shown`, `missing` or `refused` (a
  // network path, which it never looks up).
  pick: (need, title, at) => invoke("arroxy:pick", need, title, at),
  reveal: (file) => invoke("arroxy:reveal", file),
  // The log's file in the file manager, for Settings' Logs.
  showLogs: () => invoke("arroxy:show-logs"),
  // Electron's, Chromium's and Node's versions, for About.
  versions: () => invoke("arroxy:versions"),
  // Why no graphics card draws the window, if none does.
  noGraphics: () => invoke("arroxy:no-graphics"),
  // Install for a tool Arroxy's own build can't be set up for: opens
  // a visible terminal on this computer that runs the command the core
  // offers for `tool` as `install_tool` on its queue record's notice about
  // `tool`.  Answers false
  // when no terminal program could be started, so the page shows the
  // command; rejects when the core offers no install of `tool` now, as
  // once the tool was set up meanwhile.
  installTool: (tool) => invoke("arroxy:install-tool", tool),
  // The store's page of Arroxy's browser extension, opened in the browser it
  // names where the system allows it (storePage.ts).
  storePage: {
    opensItself: (browser, sandbox) => invoke("arroxy:store-page", "opensItself", browser, sandbox),
    open: (browser, sandbox) => invoke("arroxy:store-page", "open", browser, sandbox),
  },
  // Start at login as the system holds it (loginItem.ts): `on` hears each
  // time the app applied the setting.
  login: {
    switchedOff: () => invoke("arroxy:login-off"),
    on: (f) => listen("arroxy:login-applied", f),
  },
  // The device's global shortcut (hotkey.ts): `state` is how it stands
  // now, `on` hears each change, answering a function that stops listening;
  // `pause` lets the window have its keys while Settings records new ones.
  hotkey: {
    state: () => invoke("arroxy:hotkey"),
    on: (f) => listen("arroxy:hotkey-state", f),
    pause: (paused) => invoke("arroxy:hotkey-pause", paused),
    // The user's act of asking for it, and the first-start wizard's try:
    // a press while `tryIt(true)` reaches `caught` and adds nothing.
    ask: () => invoke("arroxy:hotkey-ask"),
    tryIt: (trying) => invoke("arroxy:hotkey-try", trying),
    caught: (f) => listen("arroxy:hotkey-caught", f),
  },
  // Notifications' permission, where the OS asks one (notifications.ts):
  // `test` shows one notification, `openSettings` the OS's pane for them.
  notifications: {
    test: () => invoke("arroxy:notifications-test"),
    openSettings: () => invoke("arroxy:notifications-settings"),
  },
  playing: (plays) => invoke("arroxy:playing", plays),
  // The clipboard watch (clipboard.ts): `on` hears each copy's links and
  // tells the shell the page listens, so a copy read before it did comes.
  clipboard: {
    on: (f) => {
      const stop = listen("arroxy:clipboard", f);
      void invoke("arroxy:clipboard-listen");
      return stop;
    },
  },
  // The download the window is to show (atDownload.ts): `on` hears each and
  // tells the shell the page listens, so one asked for before it did comes.
  atDownload: {
    on: (f) => {
      const stop = listen("arroxy:at-download", f);
      void invoke("arroxy:at-download-listen");
      return stop;
    },
  },
  // The app menu's items that show a place in the window (menu.ts): `on`
  // hears each, answering a function that stops listening.
  menu: {
    on: (f) => listen("arroxy:menu", f),
  },
  // Whether this desktop shows the app's tray icon; where it doesn't,
  // closing the window quits the app, whatever Close to tray says.
  tray: () => invoke("arroxy:tray"),
  // The window's own picture as PNG bytes (capture.ts), for a feedback
  // report's screenshot; undefined when it shows nothing.
  captureWindow: () => invoke("arroxy:capture"),
  // The path of a file dropped on the window, which a sandboxed page can't
  // read itself; "" for one with no path on disk.
  pathOf: (file) => webUtils.getPathForFile(file),
  // Explore, the built-in browser (explore.ts), typed by the client root's
  // `ExploreBridge` (packages/client/src/explore.ts): `place` says where its
  // page goes, in the window's CSS pixels, or that it is covered or left;
  // `shot` is a picture of it; `do` sends a toolbar verb; `state` and `on`
  // give its page as the toolbar shows it, `on` answering a function that
  // stops listening; `toasts` shows the window's toasts over its page, and
  // `onToast` hears what became of each; `onAdd` hears each add begun on the
  // page, for the window to send.
  explore: {
    state: () => invoke("arroxy:explore", "state"),
    place: (where) => invoke("arroxy:explore", "place", where),
    shot: () => invoke("arroxy:explore", "shot"),
    cookies: () => invoke("arroxy:explore", "cookies"),
    do: (verb) => invoke("arroxy:explore", "do", verb),
    on: (f) => listen("arroxy:explore-state", f),
    toasts: (t) => invoke("arroxy:explore", "toasts", t),
    onToast: (f) => listen("arroxy:explore-toast", f),
    onAdd: (f) => listen("arroxy:explore-add", f),
  },
};

contextBridge.exposeInMainWorld("arroxyShell", arroxyShell);

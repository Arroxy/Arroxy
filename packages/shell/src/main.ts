// The desktop app's main process: makes sure the right daemon runs, holds
// one session with it for the app's life, and offers the window and the
// tray (ARCHITECTURE.md, Daemon, "Lifetime").  No product logic: what the
// app shows comes from the core.
//
//   electron packages/shell [--data <folder>] [--hidden]
//
// `--hidden` starts in the tray, as a client that opens the app asks.

import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  type MessageBoxOptions,
  nativeTheme,
  powerMonitor,
  shell,
} from "electron";
import electronUpdater from "electron-updater";
import { WriteReport } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { QueueRecord } from "@arroxy/contract/records";
import { read } from "@arroxy/contract/decode";
import { Cause, Effect, Exit, Schema } from "effect";
import {
  connect,
  ended as daemonEnded,
  ensure,
  forceStop,
  HIDDEN,
  hello,
  loopbackEndpoint,
  stop,
} from "@arroxy/client/node/connect";
import { ExplorePlace, ExploreToasts, ExploreVerb } from "@arroxy/client/explore";
import { checkout, defaultDataFolder, isUserDataFolder } from "@arroxy/os/dataFolder";
import { withDevTools } from "@arroxy/os/devTools";
import { appMenuUnsupported, thisInstall } from "@arroxy/os/installKind";
import { appImageFile } from "@arroxy/os/appImage";
import { inTurn, lockHeld } from "@arroxy/os/lock";
import { runsTranslated } from "@arroxy/os/translated";
import { APP_ID, PRODUCT_NAME } from "./identity.ts";
import { appFolder, serveCommand } from "./command.ts";
import { holdQuitDuringStart } from "./startQuit.ts";
import { windowButtons } from "./buttons.ts";
import { captureWindow } from "./capture.ts";
import { chromiumLook } from "./chromiumLook.ts";
import { coreLog, daemonLog, startDaemon } from "./daemon.ts";
import { installOnceDrained, stopHeld } from "./drain.ts";
import { askedMemory, ozoneOf } from "./hotkey.ts";
import { openNotificationSettings } from "./notifications.ts";
import { sweepLeftovers } from "./leftovers.ts";
import {
  givesWay,
  installedArroxy,
  NOT_INSTALLED,
  open as openApp,
  portableUpdater,
} from "./portable.ts";
import { live, servesAgain, type Started } from "./life.ts";
import { answerDialogs } from "./dialogs.ts";
import { displayThere } from "./display.ts";
import { installCommandOf, openInstallTerminal, thisComputer } from "./installTerminal.ts";
import {
  applyLoginItem,
  configHome,
  launchedByLoginWindow,
  linuxAutostart,
  loginItem,
  type LoginItems,
  loginSwitchedOff,
  readStartupApproval,
  startupOff,
} from "./loginItem.ts";
import { applyMenuEntry, dataDirs, dataHome } from "./menuEntry.ts";
import { opener, windowsReg } from "./opener.ts";
import { oldArroxyArgs } from "./oldArroxy.ts";
import { builtReporting, reportingArgs } from "./reporting.ts";
import { type Explore, explore, windowMenus } from "./explore.ts";
import { follow } from "./follow.ts";
import { oldSignIns } from "./oldSignIns.ts";
import { windowGone } from "./windowGone.ts";
import { clipboardWatch } from "./clipboard.ts";
import { appMenu, takesFeedback } from "./menu.ts";
import { say, speak } from "./say.ts";
import { webPage } from "./opening.ts";
import { givenIn, outside, wordsOf } from "./outside.ts";
import { graphicsOf } from "./graphics.ts";
import { type DeviceSeen, devicePrefs, type NeedsSeen, useNames } from "./status.ts";
import { names, namesQuery, noNames, pickedIn } from "@arroxy/client/names";
import type { AgentApp } from "@arroxy/client/bridge";
import { hostApps } from "@arroxy/os/hostCommand";
import { addTo, type AppsHost } from "./agentApps.ts";
import { kept } from "./kept.ts";
import { opensMaximised } from "./maximised.ts";
import { systemTheme, type Theme } from "./theme.ts";
import { knownTheme } from "@arroxy/client/themes";
import type { ThemeId } from "@arroxy/contract/values";
import { linuxShowsTray, type Presence, presence } from "./tray.ts";
import { preferSystemLibnotify } from "./systemLibnotify.ts";
import { xwaylandAt } from "./xserver.ts";
import { explained, questions } from "./question.ts";
import { type Holdable, sessionEnd } from "./sessionEnd.ts";
import { SESSION_MODULE, shutdownBlocker } from "./sessionBlock.ts";
import { quitLosses } from "./stopLosses.ts";
import { commandArgs, runCommand } from "./appImageCommand.ts";
import { appImageUpdater, clearBeside, openAppImage } from "./appImageUpdater.ts";
import { clearUpdaterCache, makeUpdater, type Updater, WHOLE_INSTALL } from "./updater.ts";
import {
  answerMembers,
  answerRenderer,
  registerScheme,
  rendererWindow,
  serveRenderer,
  tellRenderer,
} from "./window.ts";

// What this start was told, and the app's own switches among it: what a link
// brings is never one.
const VALUED = ["--data"];
const words = wordsOf(process.argv.slice(1), VALUED);
const flag = (name: string) => {
  const i = words.own.indexOf(name);
  return i >= 0 ? words.own[i + 1] : undefined;
};
// A package holds the bundles (`package/bundle.ts`): the daemon's and the
// CLI's entries beside this file, the renderer's build and the assets above it.
const here = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const entryOf = (bundled: string, source: string) =>
  checkout === undefined ? here(`./${bundled}.js`) : fileURLToPath(import.meta.resolve(source));
// An AppImage started as the `arroxy` command (`commandArgs` says when) is
// the CLI, which runs before anything of the app's.
const asCommand = commandArgs(process.env, process.argv, process.execPath);
if (asCommand !== undefined)
  process.exit(
    runCommand({
      runtime: process.execPath,
      entry: entryOf("cli", "@arroxy/cli/main"),
      args: asCommand,
      env: process.env,
    }),
  );
// On macOS the Dock shows Arroxy while its window shows, as the Windows
// taskbar does: a hidden start, and a close to the tray, leave the menu-bar
// icon alone.  The package starts out of the Dock (`LSUIElement`,
// package/config.ts), so a hidden start never shows it there, not even for
// a moment; any other start puts it in the Dock once Electron is ready, as a
// person who opened Arroxy expects, without waiting for its core.  Electron's
// `dock.hide` does nothing within a second of a `dock.show`, so a window
// closed that fast keeps the icon until its next close.  What was last asked
// is kept, since macOS reports a `dock.show` only some time after it.
let docked = app.dock?.isVisible();
const inDock = (shows: boolean) => {
  if (app.dock === undefined || docked === shows) return;
  docked = shows;
  if (shows) void app.dock.show();
  else app.dock.hide();
};
// Whether this start is hidden: asked so, as a login asks (loginItem.ts),
// or on macOS opened by the OS at login otherwise: reopened by it, or by the
// main-app login item an earlier Arroxy registered, until this one's start
// replaces that.
const startsHidden = (async () =>
  words.own.includes(HIDDEN) ||
  (process.platform === "darwin" &&
    ((await app.whenReady().then(() => app.getLoginItemSettings().wasOpenedAtLogin)) ||
      (await launchedByLoginWindow(process.pid)))))();
void startsHidden.then((hidden) => inDock(!hidden || window?.isVisible() === true));
const rendererFolder =
  checkout === undefined
    ? here("../renderer")
    : path.join(checkout, "packages", "renderer", "dist");
// `--data`, else the folder every client reaches by default: ARROXY_DATA,
// else this checkout's dev data folder, else this user's.
const dataFolder = path.resolve(flag("--data") ?? defaultDataFolder(checkout));
const start = startDaemon({
  runtime: process.execPath,
  translated: runsTranslated(),
  // A login's own start, never the Restart a person asked for since.
  unattended: async () => restarting === undefined && (await startsHidden),
  entry: entryOf("core", "@arroxy/core/main"),
  // Run from a checkout, the daemon's Automatic folders stay beside its
  // data folder, as the dev daemon's do (scripts/dev.ts).  Whether this is
  // a checkout's app or a user's is `checkout`, which the package's build
  // sets; `app.isPackaged` only says how Electron runs it.
  home: checkout === undefined ? os.homedir() : path.join(path.dirname(dataFolder), "home"),
  // A dev app's core has the fixture site and every area on, and the tools list a dev tools
  // cache holds when ARROXY_DEV_TOOLS names one; a user's has the
  // tools list its package carries (scripts/tools/shipped.ts).
  // A test's app passes `--no-tool-search` on, so its core finds none of
  // the computer's own tools.  A user's app on the user's own data folder
  // asks its core to import old Arroxy's settings.  The app names the
  // report and feedback addresses its build was given (`reporting.ts`).
  args: [
    ...oldArroxyArgs({ checkout, ownDataFolder: isUserDataFolder(dataFolder) }),
    ...reportingArgs(builtReporting),
    ...(checkout === undefined
      ? ["--tools", path.join(process.resourcesPath, "tools")]
      : withDevTools([
          "--fixture-site",
          "--all-areas",
          ...(words.own.includes("--no-tool-search") ? ["--no-tool-search"] : []),
        ])),
  ],
});
// Where the OS shows no tray, closing the window is Quit and a hidden
// start shows the window.  A Linux desktop is asked at start and again at
// each close (`linuxShowsTray`), since its tray host may come later, such
// as an extension that loads after the login started the app; its tray is
// made either way.
let hasTray = process.platform !== "linux";
const showsTray = async () =>
  process.platform === "linux" ? (hasTray = await linuxShowsTray()) : hasTray;

// The app's profile lives with the data folder it runs on, never in
// Electron's default (`<appData>/arroxy-app`, the staged name), so a
// checkout's app and the user's keep theirs apart: nothing above this line,
// and no import's top level, may touch the profile.
app.setPath("userData", appFolder(dataFolder));
// What people read in the menus, dialogs and notifications Electron titles
// itself.  Electron also names the store of its sign-ins' key after it, as
// it starts the network service after this line: "Arroxy Safe Storage" in
// macOS's Keychain and Linux's secret store, both of which tell it apart
// from old Arroxy's "arroxy Safe Storage" (see docs/adr/0013-own-name-and-data-folder.md).
app.setName(PRODUCT_NAME);
// Windows shows notifications under the installer's app id.
if (process.platform === "win32") app.setAppUserModelId(APP_ID);
// The AppImage file this app runs from, if it does.
const appImage = appImageFile(process.env, process.execPath);
// Windows' portable file, which the person started (portable.ts).
const own = thisInstall();
const portable = own.kind === "portable" ? own.file : undefined;
// Before Electron loads its libnotify, at the first notification.
if (appImage !== undefined) preferSystemLibnotify();
// Chromium downloads a spelling dictionary for the system's language from
// Google as each session is made, before the person has done anything, and
// Arroxy contacts no one it doesn't tell of.  Windows has a checker of its
// own, which Chromium asks for each language Windows has a dictionary for: it
// goes on, and a download for any other language finds no address.  Linux has
// none, so no language is checked there.  macOS always asks its own and
// ignores this.  Turning the checker off (`setSpellCheckerEnabled`) comes too
// late to stop the first download.
app.on("session-created", (ses) =>
  process.platform === "win32"
    ? ses.setSpellCheckerDictionaryDownloadURL("data:,")
    : ses.setSpellCheckerLanguages([]),
);
registerScheme();
const look = chromiumLook(app);

let window: BrowserWindow | undefined;
// What the window does when its page process ends (windowGone.ts).
let gone: ReturnType<typeof windowGone> | undefined;
// A checkout's app's dev menu (devMenu.ts), loaded once the app starts.
let devMenu: typeof import("./devMenu.ts") | undefined;
let shown: Presence | undefined;
let browser: Explore | undefined;
let quitting = false;
// A Quit that ends in the installer: the app stays up until it runs.
let installing = false;
// An answer that never comes.  Held here for good: Electron refuses a
// renderer's call once the promise it waits for is garbage-collected.
const unanswered = new Promise<never>(() => {});
// The device's Close to tray, as its record says.
let closeToTray = true;
// Listening from the start: Chromium may answer before the app is ready.
const noGraphics = graphicsOf(app, app.whenReady());
const buttons = windowButtons(process.platform, process.getSystemVersion());
// Has what the system draws of the app follow the device's look and zoom, once the app is ready.
let followLook:
  | ((look: {
      readonly theme: Theme;
      readonly lightTheme: ThemeId;
      readonly darkTheme: ThemeId;
      readonly zoom: number;
    }) => void)
  | undefined;
// The clipboard watch, on while the device's record has it on.
const watch = clipboardWatch({
  read: () => clipboard.readText(),
  focused: () => window?.isFocused() === true,
  offer: (links) => tellRenderer(window, "arroxy:clipboard", links),
});

// What the system has the app open.  macOS may tell of it before the app is ready.
const given = outside((g) => tellRenderer(window, "arroxy:outside", g));
// Shows the window, or has the start show it once it can.
let givenEarly = false;
let opensWindow = (): void => {
  givenEarly = true;
};
// The starts that handed this app what they were to open, each by a name of its own: a process's
// number comes again, in a Flatpak with every start.
const givenFrom = new Set<unknown>();
const thisStart = randomUUID();
const givenHere = () => givenIn(words.all, process.cwd(), VALUED);
const takeGiven = (things: ReadonlyArray<string>) => {
  if (things.length === 0 || quitting) return;
  if (given.take(things)) opensWindow();
};
const openedOnMac = (e: Electron.Event, what: string) => {
  e.preventDefault();
  takeGiven(givenIn([what], "/"));
};
app.on("open-url", openedOnMac);
app.on("open-file", openedOnMac);

const hideWindow = () => {
  window?.hide();
  inDock(false);
  // Not under Quit's question, whose answer may end the app.
  if (!asking) shown?.closed();
};
// Whether the window is on its way out of full screen, and hides once it is out.
let leaving = false;
let hidesNext = false;
// Hides the window to the tray, out of full screen first: a full-screen window
// hidden on macOS leaves its own Space behind, black.
const putAway = () => {
  if (process.platform !== "darwin") return hideWindow();
  if (!leaving && window?.isFullScreen() !== true) return hideWindow();
  hidesNext = true;
  if (leaving) return;
  leaving = true;
  const left = () => {
    if (!leaving) return;
    leaving = false;
    clearTimeout(late);
    window?.off("leave-full-screen", left);
    if (hidesNext && !quitting) hideWindow();
    hidesNext = false;
  };
  // macOS can refuse to leave, and Electron then says nothing.
  const late = setTimeout(left, 3000);
  window?.once("leave-full-screen", left);
  window?.setFullScreen(false);
};

const show = () => {
  hidesNext = false;
  // Closed for good while a Quit still runs, which an update's install can
  // hold for minutes.
  if (window?.isDestroyed() === true) return;
  if (window === undefined) {
    window = rendererWindow(appIcon, buttons.options());
    opensMaximised(window, path.join(app.getPath("userData"), "maximised"));
    buttons.over(window);
    windowMenus(window, app.isPackaged);
    devMenu?.scenarioWindow(window, dataFolder);
    shown?.window(window);
    // A reload, or a renderer that died, closed Settings' recorder and the player.
    const reloaded = () => {
      shown?.pauseHotkey(false);
      shown?.tryHotkey(false);
      shown?.playing("window", false);
    };
    window.webContents.on("did-navigate", reloaded);
    window.webContents.on("render-process-gone", reloaded);
    // The page process's own end, which nothing in the page sees.
    gone = windowGone({
      report: (crash) =>
        coreCall?.("edit", { batch: [{ ref: { _tag: "diagnostics" }, patch: { crash } }] }),
      reload: () => {
        if (window !== undefined && !window.isDestroyed()) window.webContents.reload();
      },
      now: Date.now,
      quitting: () => quitting,
      visible: () => window?.isVisible() === true,
    });
    window.webContents.on("render-process-gone", (_e, d) => {
      given.load();
      gone?.gone(d);
    });
    window.on("focus", () => void watch.focus());
    window.webContents.on("did-navigate", () => {
      given.load();
      void watch.load();
    });
    window.on("close", (e) => {
      if (quitting) return;
      e.preventDefault();
      if (devMenu?.quitsOnClose(dataFolder) === true) return void quit();
      // A try of the shortcut ends with the window, hidden or not.
      shown?.tryHotkey(false);
      void showsTray().then((tray) => {
        // A Quit begun while the desktop was asked ends the window itself.
        if (quitting) return;
        if (!tray || !closeToTray) return void quit();
        putAway();
      });
    });
  }
  inDock(true);
  // Shown alone, a minimised window that was maximised would come back smaller.
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  gone?.shown();
};
// Shows the window over the app in front, which `show` alone doesn't do on a
// Mac unless the person's own click asks for it.  macOS gives the keyboard only
// to an app the person has used since it started; the window is on top anyway.
// The keyboard goes to the window's own page, not to a site in Explore.
const showOver = () => {
  if (quitting) return;
  show();
  if (window?.isDestroyed() !== false) return;
  window.webContents.focus();
  if (process.platform !== "darwin") return;
  window.showInactive();
  app.focus({ steal: true });
};

// Stops the core for good, however the app ends (drain.ts, `stopHeld`).
const stopCore = () =>
  Effect.runPromiseExit(stopHeld(stop(dataFolder, "shell"), () => lockHeld(dataFolder)));
// While a Quit has yet to stop the core: the app stays until it has.
let stopping = false;

// Quit drains the daemon, whose session then closes and ends the app.
// The OS ending the session asks nothing: `ask` is false.
let asking = false;
// `install`: the Quit of a downloaded update, which relaunches the app.
const quit = async (ask = true, install = false) => {
  if (quitting || (ask && asking)) return;
  // With the question about the core open there is no session whose end
  // would end the app: a Quit from anywhere is the question's own.
  if (question.quit()) return;
  if (ask) {
    asking = true;
    const go = await quitAnyway(install).finally(() => (asking = false));
    if (!go || quitting) return;
    // The core may have died while Quit asked, with its own question open since.
    if (question.quit()) return;
  }
  quitting = stopping = true;
  // Explore's last cookies reach the core before it drains.
  await browser?.flush();
  installing = install;
  // A Restart's core may not be there to stop yet.
  await restarting;
  const stopped = await stopCore();
  stopping = false;
  // With no session, as when a boot failed while Quit asked, none ends the app.
  if (Exit.isFailure(stopped) || (!install && coreCall === undefined))
    return install ? notUpdated() : app.exit(0);
  if (!install) return;
  // `stop` answers once the drain has begun: the installer waits for the
  // daemon to let go of the data folder, so nothing runs on the binary it replaces.
  let failed: Promise<Error> | undefined;
  const ran = await Effect.runPromise(
    installOnceDrained(
      () => lockHeld(dataFolder),
      () => void (failed = updater?.quitAndInstall()),
    ),
  ).catch((e: unknown) => {
    console.error("Installing the update:", e);
    return undefined;
  });
  if (ran !== true) {
    if (ran === false)
      console.error("The update wasn't installed: the daemon didn't let go of the data folder");
    return notUpdated();
  }
  // A started installer ends the app, so past here none started and the
  // daemon is gone.
  console.error("The update wasn't installed:", await failed);
  // On macOS nothing touched the app, and an AppImage whose update couldn't
  // take its place is whole: it opens again, its window too, and offers the
  // update again.
  const args = words.own.filter((a) => a !== HIDDEN);
  if (appImage !== undefined) openAppImage(appImage, args);
  else if (process.platform === "darwin") app.relaunch({ args });
  return notUpdated();
};

// Ends an app whose Quit for an update installed nothing.  No install
// touches the portable's own file: it opens again and says so, rather than
// be gone without a word.
const notUpdated = async () => {
  if (portable !== undefined) {
    const args = words.own.filter((a) => a !== HIDDEN && a !== NOT_INSTALLED);
    await openApp(portable, [...args, NOT_INSTALLED]).catch((e: unknown) =>
      console.error("The portable couldn't be opened again:", e),
    );
  }
  app.exit(0);
};

// What stopping now cuts short, from the queue's record, shown before Quit
// drains; whether the user quits anyway.
const quitAnyway = async (forUpdate: boolean) => {
  const call = coreCall;
  const lost = await Effect.runPromise(
    quitLosses(
      call === undefined
        ? undefined
        : Effect.tryPromise(() => call("get", { ref: { _tag: "queue" } })).pipe(
            Effect.map((q) => read(QueueRecord, q)),
          ),
      Effect.scoped(
        Effect.flatMap(connect(dataFolder, "shell"), (s) =>
          s.call("get", { ref: { _tag: "queue" } }),
        ),
      ).pipe(Effect.map((q) => read(QueueRecord, q))),
      forUpdate,
    ),
  );
  if (lost.length === 0) return true;
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: say(
      !forUpdate
        ? "dialog.quitTitle"
        : portable === undefined
          ? "dialog.restartTitle"
          : "dialog.installTitle",
    ),
    detail: lost.join("\n"),
    buttons: [say(forUpdate ? "dialog.restart" : "dialog.quit"), say("dialog.cancel")],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
};

// The OS ending the session is Quit, so the daemon drains and its end
// never reads as a crash, whose dialog would hold the shutdown.  macOS and
// Linux wait for it (sessionEnd.ts); Windows tells only top-level windows,
// never the tray: a window that is never shown, and loads nothing, hears
// it.  Windows waits too where the shell's native module is there to give
// it the reason (sessionBlock.ts); without it the app exits on the OS's
// word without waiting.
let giveReason = () => {};
const sessionEnding = sessionEnd({
  drain: () => void quit(false),
  exit: () => app.exit(0),
  later: (ms, f) => void setTimeout(f, ms).unref(),
  block: () => giveReason(),
});

const quitOnSessionEnd = () => {
  // macOS and Linux: held until the app exits (sessionEnd.ts).
  // Electron's typings leave out the event its docs say `shutdown` carries.
  powerMonitor.on("shutdown", ((e: Holdable) => sessionEnding.hold(e)) as () => void);
  if (process.platform !== "win32") return;
  const listener = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    webPreferences: { sandbox: true },
  });
  const block = shutdownBlocker(
    checkout === undefined
      ? path.join(process.resourcesPath, SESSION_MODULE)
      : path.join(checkout, "packages", "shell", "native", SESSION_MODULE),
  );
  // Only `session-end`: a session's end that another app vetoes leaves
  // the downloads running.
  if (block === undefined) return void listener.on("session-end", () => void quit(false));
  // The query, refused with a reason, holds the session's end, which then
  // waits for the app; a veto then would still have started the drain.
  giveReason = () => {
    try {
      // What Windows' "preventing shutdown" screen says while the drain runs.
      block(listener.getNativeWindowHandle(), say("quit.shutdownReason"));
    } catch (e) {
      process.stderr.write(`Windows wasn't given the shutdown's reason: ${String(e)}\n`);
    }
  };
  listener.on("query-session-end", (e) => sessionEnding.hold(e));
  listener.on("session-end", (e) => sessionEnding.hold(e));
};

// Arroxy's logo, as the website shows it (arroxy-site's `icon-512.png`):
// the window's icon, and in the tray at 18 points.
const assets = fileURLToPath(new URL("../assets/", import.meta.url));
const appIcon = path.join(assets, "icon.png");

// Start at login as the core's setting says, wherever a login can start
// this app again (loginItem.ts).  Unless the setting was just turned on, an
// item the user switched off in the system stays off: on Windows one that is
// already right is left alone, and one written anew, as when the installed
// app takes the portable's place, is written as switched off.
let loginOn: boolean | undefined;
let loginChanges = 0;
const thisLoginItem = () =>
  loginItem({
    packaged: app.isPackaged,
    execPath: process.execPath,
    env: process.env,
    platform: process.platform,
    ownDataFolder: isUserDataFolder(dataFolder),
  });
const loginItems: LoginItems = {
  get: (of) => app.getLoginItemSettings(of),
  set: (s) => app.setLoginItemSettings(s),
};
const applyStartAtLogin = async (on: boolean) => {
  const turnedOn = on && loginOn === false;
  loginOn = on;
  const change = ++loginChanges;
  const item = thisLoginItem();
  if (item._tag === "autostart")
    linuxAutostart(configHome(process.env, os.homedir()), on ? item.exec : undefined, {
      turnedOn,
      written: path.join(app.getPath("userData"), "login-entry"),
    });
  else if (item._tag === "item") {
    const off =
      on &&
      !turnedOn &&
      startupOff(await readStartupApproval(process.platform, process.env["SystemRoot"]));
    // A later change, made while Windows was asked, has the last word.
    if (change === loginChanges) applyLoginItem(item, on, turnedOn, loginItems, off);
  }
  tellRenderer(window, "arroxy:login-applied", undefined);
};

// The AppImage's own app-menu entry as the core's setting says, wherever
// this app adds one (menuEntry.ts).
const applyAppMenuEntry = (on: boolean) => {
  const install = thisInstall();
  if (
    install.kind !== "appimage" ||
    appMenuUnsupported({ ownDataFolder: isUserDataFolder(dataFolder), install }) !== undefined
  )
    return;
  applyMenuEntry(
    {
      dataHome: dataHome(process.env, os.homedir()),
      dataDirs: dataDirs(process.env),
      icon: appIcon,
    },
    install.file,
    on,
  );
};

// Which app the system opens magnet links and torrent files with, for
// Settings and the Torrents page, which ask for a change only as the person does.
const answerOpens = () => {
  const o = opener({
    platform: process.platform,
    packaged: app.isPackaged,
    ownDataFolder: isUserDataFolder(dataFolder),
    install: thisInstall(),
    execPath: process.execPath,
    configHome: configHome(process.env, os.homedir()),
    dataHome: dataHome(process.env, os.homedir()),
    dataDirs: dataDirs(process.env),
    desktops: process.env["XDG_CURRENT_DESKTOP"] ?? "",
    scheme: {
      is: (s) => app.isDefaultProtocolClient(s),
      take: (s) => app.setAsDefaultProtocolClient(s),
      leave: (s) => app.removeAsDefaultProtocolClient(s),
    },
    reg: windowsReg(process.env["SystemRoot"]),
    open: (url) => shell.openExternal(url),
  });
  answerMembers("arroxy:opens", {
    state: o.state,
    set: (kind, on) => {
      if (kind !== "magnet" && kind !== "torrent") throw new Error(`Nothing opens ${String(kind)}`);
      return o.set(kind, on === true);
    },
    choose: o.choose,
  });
};

// The `arroxy` command on the PATH: put there or pointed at this app
// at each start, and Settings' state, Install and Remove.
const answerCommand = () => {
  const command = serveCommand({
    packaged: app.isPackaged,
    runtime: process.execPath,
    entry: entryOf("cli", "@arroxy/cli/main"),
    // Packaging builds it there (launcher/build.ts).
    launcher: path.join(process.resourcesPath, "arroxy.exe"),
    dataFolder,
    folder: app.getPath("userData"),
    env: process.env,
    home: os.homedir(),
    platform: process.platform,
  });
  const apps: AppsHost = {
    folder: app.getPath("userData"),
    platform: process.platform,
    version: app.getVersion(),
    icon: appIcon,
    // In a Flatpak or a Snap, Electron sees only the sandbox's own apps,
    // and on Windows a Store app, as Claude Desktop installs, may register
    // its links where Electron doesn't look: there the OS's opener decides.
    takes: (url) =>
      ["flatpak", "snap"].includes(thisInstall().kind) ||
      (process.platform === "win32" && url.startsWith("claude:")) ||
      app.getApplicationNameForProtocol(url) !== "",
    open: {
      link: (url) =>
        shell.openExternal(url).then(
          () => true,
          () => false,
        ),
      file: async (file) => (await shell.openPath(file)) === "",
    },
  };
  answerMembers("arroxy:command", {
    state: () => command.state(),
    install: () => command.install(),
    remove: () => command.remove(),
    host: () => command.host(),
    // Only an app this computer offers: the shell opens what it made itself.
    addTo: async (to) => {
      if (!hostApps(process.platform).includes(to as AgentApp))
        throw new Error(`No agent app ${String(to)} here`);
      return addTo(await command.entry(), to as AgentApp, apps);
    },
  });
  void command.atStart().catch((e: unknown) => console.error("The arroxy command:", e));
};

// The app's update (updater.ts): Install has the core download it on
// the user's route, installs the core's copy, then the app quits through
// the drain and relaunches.  The core's record says whether this install
// updates from the app, and offers Install only then.
// The queue's record as last seen is `queue`, below.
const queueWatchers = new Set<(q: Read<typeof QueueRecord>) => void>();
let coreCall: ((method: string, payload: unknown) => Promise<unknown>) | undefined;
const sessionAwaited = new Set<() => void>();
const sessionSettled = () => {
  for (const f of sessionAwaited) f();
  sessionAwaited.clear();
};
// The call of this app's session, waited for while the core starts: the window
// has a session of its own, which may show an update a moment before this one
// is open.  None is coming while the question about the core is open.
const ownCall = async () => {
  if (coreCall === undefined && question.open() === undefined && !quitting)
    await new Promise<void>((f) => sessionAwaited.add(f));
  if (coreCall === undefined) throw new Error(say("update.coreNotRunning"));
  return coreCall;
};
// The record as the updater reads it, decoded once per record; one that
// can't be read reaches no watcher, and the window and tray still get it.
let typedQueue: Read<typeof QueueRecord> | undefined;
const seeQueue = (q: Record<string, unknown> | undefined) => {
  try {
    typedQueue = q === undefined ? undefined : read(QueueRecord, q);
  } catch (e) {
    typedQueue = undefined;
    return console.error("The queue's record couldn't be read", e);
  }
  if (typedQueue !== undefined) for (const f of queueWatchers) f(typedQueue);
};
// Removing electron-updater's cache at start, which an Install waits out.
let cacheCleared: Promise<void> = Promise.resolve();
// electron-updater's updater is made at the first Install, never at the
// app's start: nothing about updates can keep the app from starting.
let updater: Updater | undefined;
const ownUpdater = () =>
  appImage !== undefined
    ? appImageUpdater(appImage)
    : portable !== undefined
      ? portableUpdater(APP_VERSION, () => app.exit(0))
      : electronUpdater.autoUpdater;
const updaterNow = () =>
  (updater ??= makeUpdater(
    ownUpdater(),
    {
      latest: () => typedQueue,
      onRecord: (f) => (queueWatchers.add(f), () => void queueWatchers.delete(f)),
      read: async () =>
        read(QueueRecord, await (await ownCall())("get", { ref: { _tag: "queue" } })),
      send: async ({ _tag, ...payload }) =>
        read(WriteReport, await (await ownCall())(String(_tag), payload)),
    },
    undefined,
    undefined,
    portable === undefined ? undefined : WHOLE_INSTALL,
  ));
// Install, from the window or the tray's Restart to update: the core's
// copy goes to the updater, then Quit installs it.  Declined at Quit's
// question, the update stays downloaded for the next Install.
const installUpdate = async () => {
  await cacheCleared;
  const u = updaterNow();
  await u.install();
  void quit(true, true);
};
const answerUpdate = () => {
  answerRenderer("arroxy:update", installUpdate);
};

// Install for a tool Arroxy's own build can't be set up for: a
// visible terminal runs the command the queue record offers for it on its
// notice about it, the latest one this session saw; false when no terminal
// program could be started.
let queue: Record<string, unknown> | undefined;
const answerInstallTool = () =>
  answerRenderer("arroxy:install-tool", async (tool) => {
    const command = installCommandOf(queue, tool);
    if (command === undefined) throw new Error(say("update.noToolInstall", { tool: String(tool) }));
    return openInstallTerminal(command, thisComputer());
  });

// Takes Electron's single-instance lock.  An older app whose daemon was
// just stopped, by this app or another client, ends on its own a moment
// later, so the lock gets that long once this app started a daemon, or
// after a start that failed midway.  Each start asks in its turn: on macOS and
// Linux the lock is a file, which an app that didn't quit leaves behind, as at
// a restart, and a start clears away one that no app seems to answer for.  Two
// at the same moment could each clear the other's, and both hold it.  Electron
// waits up to 20 s for an app that holds the lock but doesn't answer, so the
// next in turn waits longer.
const singleInstance = async (patient: boolean) => {
  const profile = app.getPath("userData");
  await mkdir(profile, { recursive: true, mode: 0o700 }).catch(() => {});
  for (let tries = patient ? 50 : 1; tries > 0; tries--) {
    // A retry tells the app holding the lock it is no new launch to show.
    // What it was started to open goes with each try, as an app that ends may hear the first.
    const more = {
      ...(tries === (patient ? 50 : 1) ? {} : { retry: true }),
      given: givenHere(),
      from: thisStart,
    };
    if (inTurn(path.join(profile, "start.lock"), 30_000, () => app.requestSingleInstanceLock(more)))
      return true;
    if (tries > 1) await new Promise((r) => setTimeout(r, 200));
  }
  return false;
};

// Whether this session's core takes feedback, read once per session; none
// until it answers, as the window's sidebar.
let feedbackTaken = false;
// One session for as long as the daemon keeps it, answering the start of
// the daemon it was with once it ends.
const session = Effect.scoped(
  Effect.gen(function* () {
    const s = yield* connect(dataFolder, "shell", (h) =>
      shown?.starting(h.state.code === "migrating" ? "migrating" : "starting"),
    );
    const core = { call: (m: string, p: unknown) => Effect.runPromise(s.call(m, p)) };
    coreCall = core.call;
    question.opened();
    sessionSettled();
    // The sites and tools the core names, for the words of what the shell tells.
    const served = yield* Effect.exit(s.call("find", namesQuery));
    const named = Exit.isSuccess(served) ? names(served.value) : noNames;
    useNames(named);
    shown?.connect(core);
    browser?.connect(core);
    const b = browser;
    const takesOld =
      b === undefined
        ? undefined
        : oldSignIns({
            call: core.call,
            explore: {
              copying: b.copying,
              push: b.push,
              spared: b.spared,
              spare: b.spare,
              take: b.takeOld,
            },
          });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        question.closed();
        shown?.connect(undefined);
        browser?.connect(undefined);
        takesOld?.stop();
        coreCall = undefined;
        useNames(undefined);
        feedbackTaken = false;
        setMenu();
      }),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => ((queue = undefined), seeQueue(undefined))));
    yield* follow(s, { _tag: "queue" }, (q) => {
      queue = q;
      const picked = pickedIn(q);
      useNames(picked === undefined ? named : { ...named, picked });
      takesOld?.queue(q);
      shown?.queue(q);
      seeQueue(q);
    });
    yield* follow(s, { _tag: "device", id: s.device }, (record) => {
      // Not read with the contract's codec, whose lenient side refuses a
      // shortcut key or zoom a newer core may allow, which would drop every
      // preference here for that one value; `devicePrefs` holds no shortcut
      // it can't read whole, and says so.
      const d = record as unknown as DeviceSeen;
      const prefs = devicePrefs(d);
      if (speak(prefs.language, app.getPreferredSystemLanguages())) spoke();
      tellNotInstalled();
      closeToTray = prefs.closeToTray;
      followLook?.(prefs);
      void watch.use(prefs.clipboardWatch);
      shown?.device(d);
    });
    yield* follow(
      s,
      { _tag: "task", where: { needsPerson: true } },
      (t) => shown?.needs(t as unknown as NeedsSeen),
      (ref) => shown?.needsNoMore(ref),
    );
    for (const w of browser?.watches ?? []) yield* follow(s, w.of, w.f);
    yield* follow(s, { _tag: "setting", key: "start_at_login" }, (r) => {
      const v = (r["spec"] as { readonly value?: unknown } | undefined)?.value ?? r["shipped"];
      applyStartAtLogin(v === true).catch((e: unknown) =>
        console.error("Start at login couldn't be set:", e),
      );
    });
    yield* follow(s, { _tag: "setting", key: "app_menu_entry" }, (r) => {
      const v = (r["spec"] as { readonly value?: unknown } | undefined)?.value ?? r["shipped"];
      applyAppMenuEntry(v === true);
    });
    // After the follows, which the window waits on: building the record
    // gathers the diagnostics.
    const feedback = yield* Effect.exit(s.call("get", { ref: { _tag: "feedback" } }));
    feedbackTaken = Exit.isSuccess(feedback) && takesFeedback(feedback.value);
    setMenu();
    yield* s.closed;
    // A session that ended on a frame it can't read is no core to open another with.
    const broken = s.broken?.();
    if (broken !== undefined) return yield* Effect.fail(broken);
    return s.hello.daemon.startId;
  }),
);

// Makes sure the right daemon runs; why not, when it doesn't.  `how` is
// `ensure`'s: the user's Restart also replaces a daemon whose boot failed,
// and a hung one that answers again starts none where none runs.
const ensured = async (
  how: { readonly replaceFailed?: boolean; readonly startIfNone?: boolean } = {},
) => {
  const exit = await Effect.runPromiseExit(ensure(dataFolder, "shell", start, how));
  return Exit.isSuccess(exit)
    ? { started: exit.value.started, replaced: exit.value.replaced }
    : { failure: Cause.squash(exit.cause) };
};

// The start that follows a question about the core, while it runs: the
// user's Restart, or none's, once the core answered again.
let restarting: Promise<unknown> | undefined;
const startAgain = (how: Parameters<typeof ensured>[0]) => async () => {
  const start = ensured(how);
  restarting = start;
  return start.finally(() => (restarting = undefined));
};
// A hello of the core, and once it is ready its answer to a session too: a
// core that hangs there would close the question about it and have it asked
// again, over and over.  A refusal is an answer, as an older app's core gives.
const answers = Effect.tap(hello(dataFolder, "shell"), (h) =>
  h.state.code === "ready"
    ? Effect.scoped(connect(dataFolder, "shell")).pipe(
        Effect.catchIf(
          (e) => e.code === "refused",
          () => Effect.void,
        ),
      )
    : Effect.void,
);

// The question about the core that the native dialog and the window both
// answer (question.ts).  On macOS a box on no window blocks the app until
// answered, and only a box on a window, its sheet, closes through `signal`:
// there the question shows the window and asks on it, the sheet covering
// the window's own buttons.
const question = questions<Omit<MessageBoxOptions, "buttons" | "signal">>({
  show: async (box, buttons, cancel, signal) => {
    const options = { ...box, buttons: [...buttons], cancelId: cancel, signal };
    if (process.platform !== "darwin") return (await dialog.showMessageBox(options)).response;
    show();
    return (await dialog.showMessageBox(window!, options)).response;
  },
  explain: explained,
  forceStop: () => Effect.runPromise(forceStop(dataFolder, undefined, undefined, start.holder)),
  changed: (q) => {
    tellRenderer(window, "arroxy:app-question", q);
    if (q !== undefined) sessionSettled();
  },
});

// Quit from a failure's dialog, with no session: a daemon another launch
// or client started meanwhile is stopped, never left without an app.
const giveUp = async () => {
  quitting = stopping = true;
  await stopCore();
  app.exit(1);
};

// The app's question and the window's Restart, Force stop and Quit
// (preload.cjs `app`): Quit with no question open is the app's Quit.
const answerApp = () => {
  const id = (of: unknown) => (typeof of === "number" ? of : undefined);
  answerMembers("arroxy:app", {
    question: () => question.open(),
    restart: (of) => question.restart(id(of)),
    forceStop: (of) => question.forceStop(id(of)),
    quit: async () => {
      if (!question.quit()) await quit();
    },
  });
};

const setMenu = () =>
  Menu.setApplicationMenu(
    appMenu(
      app.getName(),
      {
        go: (to) => {
          show();
          tellRenderer(window, "arroxy:menu", to);
        },
        quit: () => void quit(),
        open: (url) => void (webPage(url) && shell.openExternal(url)),
        feedback: feedbackTaken,
      },
      devMenu?.scenariosMenu(dataFolder),
    ),
  );

// The shell speaks another language now: what it built in the old one is built again.
const spoke = () => {
  if (app.isReady()) setMenu();
  shown?.spoke();
};

// A switch to the installed version that installed nothing ended the app, so
// the start after it says so, once it knows the person's language.
let notInstalled = words.own.includes(NOT_INSTALLED);
const tellNotInstalled = () => {
  if (!notInstalled) return;
  notInstalled = false;
  const box: MessageBoxOptions = {
    type: "warning",
    message: say("dialog.notInstalledTitle"),
    detail: say("dialog.notInstalled"),
  };
  void (window === undefined ? dialog.showMessageBox(box) : dialog.showMessageBox(window, box));
};

// Whether the installed Arroxy opened in this portable's place (portable.ts).
// Never on a data folder of a test's own, which no installed app opens.
const gaveWay = async () => {
  if (portable === undefined || notInstalled || !isUserDataFolder(dataFolder)) return false;
  const installed = await installedArroxy();
  if (installed === undefined || !givesWay(installed, APP_VERSION)) return false;
  if (path.relative(installed.exe, process.execPath) === "") return false;
  return openApp(installed.exe, words.all).then(
    () => true,
    (e: unknown) => {
      console.error("The installed Arroxy couldn't be opened:", e);
      return false;
    },
  );
};

const main = async () => {
  // The portable's earlier starts' copies of the app, beside this one's.
  if (process.platform === "win32") await sweepLeftovers(process.execPath);
  // Before this app starts a core or writes anything.
  if (await gaveWay()) return app.exit(0);
  // Before the single-instance lock, so a newer app stops an older one.
  // A drain at launch, such as a Quit moments ago, is waited out; any later
  // one is a client's stop.  A Quit meanwhile waits for it (startQuit.ts).
  const held = holdQuitDuringStart(app);
  // On Linux Electron looks for a display only after this script has begun,
  // and ends the process when it finds none: a core started by then would run
  // on without an app.  Where no display shows at a look, the core waits for
  // Electron; elsewhere it starts meanwhile, so the window comes up no later.
  const ozone = ozoneOf((name) => app.commandLine.getSwitchValue(name));
  if (process.platform === "linux" && !displayThere(ozone, process.env, os.homedir()))
    await app.whenReady();
  const state: Started = await ensured();
  // Losing it means another app holds it, whose session Quits the daemon;
  // never stop it here, since two apps started together share one.  Its
  // retries, while an older app ends, are part of the start too.
  if (!(await singleInstance("failure" in state || state.started))) return app.exit(0);
  const quitAsked = held.settled();
  // Quit during the start: its core, if any, stops, as a failure's Quit does.
  if (quitAsked) {
    await stopCore();
    return app.exit(0);
  }
  if (app.isPackaged)
    cacheCleared = Promise.all([
      clearUpdaterCache(path.join(process.resourcesPath, "app-update.yml")),
      appImage === undefined ? undefined : clearBeside(appImage).catch(() => {}),
    ]).then(() => {});
  // Until the rest of the start is done nothing serves the window's address,
  // and a window opened on it would stay blank: another start or a click on
  // the Dock only asks for the window then.
  let opens = false;
  let asked = false;
  const open = () => (opens ? show() : void (asked = true));
  app.on("second-instance", (_e, argv, _cwd, data) => {
    const more = data as {
      readonly retry?: boolean;
      readonly given?: unknown;
      readonly from?: unknown;
    } | null;
    // One that hands over something to open brings the window up only for what is new.
    const hands = Array.isArray(more?.given) && more.given.length > 0;
    if (!quitting && !hands && more?.retry !== true && !argv.includes(HIDDEN)) open();
    // Once from each start, which tries several times.
    if (Array.isArray(more?.given) && !givenFrom.has(more.from)) {
      givenFrom.add(more.from);
      takeGiven(
        givenIn(
          more.given.filter((g): g is string => typeof g === "string"),
          "/",
        ),
      );
    }
  });
  opensWindow = open;
  if (givenEarly) open();
  takeGiven(givenHere());
  app.on("before-quit", (e) => {
    // A quit that follows the OS's word the session ends, as Linux's
    // SIGTERM does, waits for the drain; the app exits when its session
    // closes.  macOS's own quit never reaches here: Electron drops it once
    // `shutdown` was prevented.
    if (sessionEnding.holdsQuit(installing) || stopping) return e.preventDefault();
    if (quitting) return;
    e.preventDefault();
    void quit();
  });
  app.on("window-all-closed", () => {});
  app.on("activate", open);
  await app.whenReady();
  // Asked while the rest starts; on X11 only, since another platform draws on no X server.
  const xwayland =
    process.platform === "linux" && ozone === "x11"
      ? xwaylandAt(
          process.env["DISPLAY"],
          process.env["XAUTHORITY"] ?? path.join(os.homedir(), ".Xauthority"),
        )
      : Promise.resolve(undefined);
  speak(undefined, app.getPreferredSystemLanguages());
  const keptIn = (name: string) => path.join(app.getPath("userData"), name);
  const theme = systemTheme(keptIn("theme"), nativeTheme);
  const lightTheme = kept(keptIn("light-theme"), knownTheme, (id) => buttons.theme("light", id));
  const darkTheme = kept(keptIn("dark-theme"), knownTheme, (id) => buttons.theme("dark", id));
  const zoom = kept(keptIn("zoom"), (z) => Number(z) || 100, buttons.zoom);
  followLook = (look) => {
    theme(look.theme);
    lightTheme(look.lightTheme);
    darkTheme(look.darkTheme);
    zoom(look.zoom);
  };
  await showsTray();
  app.dock?.setIcon(appIcon);
  // Once an update installs, the window never hears that no core is left,
  // which would tell the user to start Arroxy again under the installer.
  serveRenderer(rendererFolder, dataFolder, () =>
    installing ? unanswered : Effect.runPromise(loopbackEndpoint(dataFolder, "shell")),
  );
  const tray = presence({
    xwayland: await xwayland,
    icon: path.join(assets, "tray.png"),
    show,
    showOver,
    quit: () => void quit(),
    restartToUpdate: installUpdate,
    hotkeyChanged: (state) => {
      tellRenderer(window, "arroxy:hotkey-state", state);
    },
    hotkeyCaught: () => tellRenderer(window, "arroxy:hotkey-caught", undefined),
    hotkeyMemory: askedMemory(path.join(app.getPath("userData"), "shortcut-granted")),
    closeTold: path.join(app.getPath("userData"), "close-told"),
    everNotified: path.join(app.getPath("userData"), "notified"),
    balloons: ["portable", "scoop"].includes(thisInstall().kind),
  });
  shown = tray;
  powerMonitor.on("suspend", tray.interrupted);
  powerMonitor.on("resume", tray.interrupted);
  const b = explore({
    window: () => window,
    folder: app.getPath("userData"),
    packaged: app.isPackaged,
    add: (call) => shown?.add(call) ?? Promise.resolve(),
    playing: (page, plays) => shown?.playing(page, plays),
    look,
  });
  browser = b;
  answerMembers("arroxy:explore", {
    state: () => b.state(),
    place: (where) => b.place(Schema.decodeUnknownSync(ExplorePlace)(where)),
    shot: () => b.shot(),
    cookies: () => b.cookies(),
    do: (verb) => b.do(Schema.decodeUnknownSync(ExploreVerb)(verb)),
    toasts: (t) => b.toasts(Schema.decodeUnknownSync(ExploreToasts)(t)),
  });
  // From the checkout by its path, so no package holds it.
  if (checkout !== undefined)
    devMenu = (await import(
      pathToFileURL(path.join(checkout, "packages", "shell", "src", "devMenu.ts")).href
    )) as typeof import("./devMenu.ts");
  devMenu?.install();
  setMenu();
  quitOnSessionEnd();
  answerCommand();
  answerOpens();
  answerUpdate();
  answerApp();
  answerDialogs(() => window, dataFolder);
  answerInstallTool();
  answerRenderer("arroxy:tray", showsTray);
  answerRenderer("arroxy:capture", () => captureWindow(window));
  answerRenderer("arroxy:login-off", async () => {
    const approval = await readStartupApproval(process.platform, process.env["SystemRoot"]);
    return loginOn === true
      ? loginSwitchedOff(
          thisLoginItem(),
          loginItems,
          configHome(process.env, os.homedir()),
          approval,
        )
      : undefined;
  });
  answerRenderer("arroxy:hotkey", tray.hotkey);
  answerRenderer("arroxy:hotkey-pause", (paused) => tray.pauseHotkey(paused === true));
  answerRenderer("arroxy:hotkey-ask", tray.askHotkey);
  answerRenderer("arroxy:hotkey-try", (trying) => tray.tryHotkey(trying === true));
  answerRenderer("arroxy:notifications-test", tray.testNotification);
  answerRenderer("arroxy:notifications-settings", () =>
    openNotificationSettings(process.platform, (url) => shell.openExternal(url)),
  );
  answerRenderer("arroxy:playing", (plays) => tray.playing("window", plays === true));
  answerRenderer("arroxy:clipboard-listen", watch.listen);
  answerRenderer("arroxy:outside-listen", given.listen);
  answerRenderer("arroxy:outside-done", given.done);
  answerRenderer("arroxy:versions", () => ({
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  }));
  answerRenderer("arroxy:no-graphics", noGraphics);
  // Only now, as the portable this app was just installed from has ended.
  if (own.kind === "installer") void sweepLeftovers(process.execPath, { temp: os.tmpdir() });
  opens = true;
  if (asked && !quitting) show();
  if (!(await startsHidden) || !hasTray) show();
  // Started hidden, it leaves in front the app it found there: macOS makes
  // an app it launches active unless the launch says not to, which a login
  // item's launch says at only some logins.  Not once a window shows, as
  // when the person opened Arroxy while `lsappinfo` was asked.
  else if (process.platform === "darwin" && window === undefined) app.hide();
  const end = await live(state, {
    restart: startAgain({ replaceFailed: true }),
    again: startAgain({ startIfNone: false }),
    session,
    ended: (startId) => daemonEnded(dataFolder, startId),
    ask: (box, answers, answered) => question.ask(box, answers, answered),
    // A hello waits a handshake's time on a core that doesn't answer, so
    // the looks are that far apart.
    answersAgain: (signal) => Effect.runPromise(servesAgain(answers), { signal }),
    errorBox: (title, text) => dialog.showErrorBox(title, text),
    quitting: () => quitting,
    log: daemonLog(dataFolder),
    hungLog: () => coreLog(dataFolder),
  });
  if (end === "gave_up") return giveUp();
  // The app stays until its Quit has stopped the core, and one that installs
  // an update until its installer runs: `quit` ends the app then.
  if (end === "quitting" && (installing || stopping)) return;
  app.exit(0);
};

void main();

// The app's presence beside the window: the tray or menu-bar icon and its
// menu, the taskbar's and the dock's progress, the global shortcut and the
// notifications that answer it (ARCHITECTURE.md, Daemon, "Lifetime").  It
// shows what the core's records say and sends the calls the core offers;
// while no session is open, only Open and Quit work.

import * as fs from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  Menu,
  nativeImage,
  Notification,
  powerSaveBlocker,
  Tray,
} from "electron";
import type { HotkeyState } from "@arroxy/client/bridge";
import { linksIn } from "@arroxy/client/links";
import { callFailureText } from "@arroxy/client/live";
import { Refused } from "@arroxy/client/session";
import {
  gateOf,
  hotkeyHolder,
  ozoneOf,
  type PortalFiles,
  portalPresent,
  kwinKeys,
} from "./hotkey.ts";
import { happened, notifier } from "./notifications.ts";
import { say, spoken, translate } from "./say.ts";
import { makeSleeper, sleepNow } from "./sleepWhenDone.ts";
import {
  type Action,
  type AddSeen,
  accelerator,
  actionLabel,
  addedText,
  type DeviceSeen,
  devicePrefs,
  type Hotkey,
  keysText,
  type NeedsSeen,
  needsYou,
  type QueueSeen,
  reviewed,
  skippedText,
  trayStatus,
  type WriteSeen,
} from "./status.ts";

/** How the shell reaches the core while a session is open. */
export interface Core {
  readonly call: (method: string, payload: unknown) => Promise<unknown>;
}

export interface Presence {
  // The session's core, or undefined once it closed.
  readonly connect: (core: Core | undefined) => void;
  readonly queue: (q: QueueSeen) => void;
  readonly device: (d: DeviceSeen) => void;
  // A task that needs a person, as the core's watch of them sends it.
  readonly needs: (t: NeedsSeen) => void;
  // It needs one no more, for now.
  readonly needsNoMore: (ref: unknown) => void;
  // The window closed to the tray: the first time ever on this profile, a
  // notification says Arroxy still runs and where its icon is; on macOS the
  // second time too, where the system's own question covered the first.
  readonly closed: () => void;
  // The window the taskbar's bar goes on, once it exists.
  readonly window: (w: BrowserWindow) => void;
  // The line for the menu and tooltip while no session is open.
  readonly starting: (state: "starting" | "migrating") => void;
  // The language the shell speaks changed: shows again, in the new one, what was shown.
  readonly spoke: () => void;
  // Sends an action's `add` call (`_tag: "add"`), such as one of Explore's link menu, and
  // tells what was added as Download the copied link does.
  readonly add: (call: unknown) => Promise<void>;
  // How the device's shortcut stands with the OS.
  readonly hotkey: () => HotkeyState;
  // The user's act of asking for the shortcut, and the wizard's try of it
  // (`HotkeyHolder`); each answers how it stands after.
  readonly askHotkey: () => HotkeyState;
  readonly tryHotkey: (trying: boolean) => HotkeyState;
  // Whether a video plays in `page`, any value that stands for it (sleepWhenDone.ts).
  readonly playing: (page: unknown, plays: boolean) => void;
  // The computer goes to sleep, or wakes, by itself or by the person's hand.
  readonly interrupted: () => void;
  // One test notification, as the wizard's Allow… sends: macOS asks its
  // permission on the first, which Electron can't read.
  readonly testNotification: () => void;
  // Lets the OS have the shortcut's keys back while `paused` (`HotkeyHolder`).
  readonly pauseHotkey: (paused: boolean) => void;
}

/**
 * The tray, where `icon` is given (the OS shows one), the progress and the
 * shortcut.  `show` opens the window, as a click on the icon does outside
 * macOS, and `showOver` opens it over the app in front; `quit` is Quit; `restartToUpdate`
 * installs the core's copy of the app's update through Quit, as the
 * window's Restart to update does, and throws why it couldn't.
 * `hotkeyChanged` hears each change of how the shortcut stands.
 * `balloons`: notifications show as the tray's balloons, for an app with
 * no identity Windows' toasts show under, which needs a Start menu
 * shortcut with the app's id that only the installer makes: the portable,
 * Scoop's included, as old Arroxy's did.
 */
export const presence = (opts: {
  readonly icon: string | undefined;
  readonly show: () => void;
  readonly showOver: () => void;
  readonly quit: () => void;
  readonly restartToUpdate: () => Promise<void>;
  readonly hotkeyChanged: (state: HotkeyState) => void;
  // A press of the shortcut while the wizard tries it.
  readonly hotkeyCaught: () => void;
  // The keys the portal granted in an earlier run, and how to remember and forget a grant.
  readonly hotkeyMemory: {
    readonly granted: string | undefined;
    readonly remember: (keys: Hotkey) => void;
    readonly forget: () => void;
  };
  // The file that remembers the first close to the tray was told.
  readonly closeTold: string;
  // The file that remembers a notification was ever sent.
  readonly everNotified: string;
  // Whether the X server the app draws on is XWayland, where it could be asked (xserver.ts).
  readonly xwayland?: boolean | undefined;
  readonly balloons: boolean;
  // Whether a notification can show now, asked before each, where the OS can
  // hold up the app over one (`linuxNotifies`); absent where it can't.
  readonly notifies?: (() => Promise<boolean>) | undefined;
}): Presence => {
  const tray =
    opts.icon === undefined ? undefined : new Tray(nativeImage.createFromPath(opts.icon));
  let core: Core | undefined;
  let queueSeen: QueueSeen = {};
  let status = trayStatus(queueSeen);
  let menu = "";
  let starting: "starting" | "migrating" = "starting";
  const windows = new Set<BrowserWindow>();

  // macOS opens the icon's menu on a click, which a window as well would cover.
  // Windows opens it on a right click only, and Linux as its desktop does.
  if (process.platform !== "darwin") tray?.on("click", opts.show);
  if (opts.balloons) tray?.on("balloon-click", opts.showOver);
  const later = (ms: number, f: () => void) => {
    const t = setTimeout(f, ms);
    return () => clearTimeout(t);
  };
  const toast = notifier({
    platform: process.platform,
    clicked: opts.showOver,
    make: (title, body) => new Notification({ title, body }),
  });
  const notified = happened(opts.everNotified);
  // One ask serves all that wait for it, so they show in the order they came.
  let asking: Promise<boolean> | undefined;
  // `unseen` is called where no notification can show.
  const notify = (title: string, body: string, unseen?: () => void) => {
    // Windows shows no balloon whose text is empty.
    if (opts.balloons)
      return tray?.displayBalloon(
        body === "" ? { title: "", content: title } : { title, content: body },
      );
    if (!Notification.isSupported()) return unseen?.();
    const showIt = () => {
      toast.notify(title, body);
      notified.now();
    };
    if (opts.notifies === undefined) return showIt();
    asking ??= opts.notifies().finally(() => (asking = undefined));
    void asking.then((can) => (can ? showIt() : unseen?.()));
  };

  // Holds off idle sleep, never the display's, while the core says to.
  let blocker: number | undefined;
  const sleeper = makeSleeper({
    now: Date.now,
    after: later,
    awake: (on) => {
      if (on) blocker ??= powerSaveBlocker.start("prevent-app-suspension");
      else if (blocker !== undefined) {
        powerSaveBlocker.stop(blocker);
        blocker = undefined;
      }
    },
    sleep: () =>
      sleepNow(process.platform, (file, args) =>
        promisify(execFile)(file, [...args], { windowsHide: true }),
      ),
    failed: (why) => notify(say("notice.notSlept"), why),
    // The window shows the countdown itself, but for a video over all of it.
    // It opens for it where no notification can show, and always on a Mac,
    // where one may go unseen and nothing says so (`notifier`).  There the
    // notification comes too: another app in full screen may cover the window.
    // A site's own popup in front counts as another app: it shows no countdown.
    soon: () => {
      const front = BrowserWindow.getFocusedWindow();
      const ours = front !== null && windows.has(front);
      if (ours && !front.isFullScreen()) return;
      if (!ours && process.platform === "darwin") opts.showOver();
      notify(say("notice.sleepSoon"), say("notice.sleepSoonBody"), () => {
        // Cancelled while the OS was asked: nothing is left to show.
        if (!ours && queueSeen.sleepAt != null) opts.showOver();
      });
    },
    wentOff: () => notify(say("notice.sleepOff"), ""),
  });

  // An add's payload, told in a notification; `from`, the way in that made it.
  const send = async (
    payload: {
      readonly inputs: ReadonlyArray<{ readonly url?: unknown }>;
      readonly facts?: object;
    },
    from: "hotkey" | "tray" | "explore",
  ) => {
    const c = core;
    if (c === undefined) return notify(say("notice.nothingAdded"), say("notice.stillStarting"));
    const links = payload.inputs.map((i) => String(i.url ?? ""));
    try {
      const report = (await c.call("add", {
        ...payload,
        facts: { ...payload.facts, from },
      })) as AddSeen;
      const t = addedText(links, report);
      notify(t.title, t.body);
    } catch (e) {
      notify(say("notice.nothingAdded"), callFailureText(translate(), e));
    }
  };

  // Download the copied link: a plain add of each link in the clipboard.
  const downloadCopied = async (from: "hotkey" | "tray") => {
    if (core === undefined) return;
    const links = linksIn(await clipboard.readText());
    if (links.length === 0) return notify(say("notice.noLinkTitle"), say("notice.noLinkBody"));
    await send({ inputs: links.map((url) => ({ _tag: "link", url })) }, from);
  };

  // An action of the queue's, such as Pause downloads or Download the
  // update, as the core offers it.  What the change would cost, such as a
  // gap in a live recording, is asked first, and it lands only as asked.
  const carryOut = async (a: Action) => {
    const c = core;
    if (c === undefined) return;
    const failed = couldNot(actionLabel(a));
    try {
      const { _tag, ...payload } = a.call;
      const dry = (await c.call(_tag, { ...payload, dryRun: true })) as WriteSeen;
      const r = reviewed(a, dry);
      if (r.costs.length > 0) {
        const { response } = await dialog.showMessageBox({
          type: "question",
          message: say("tray.confirm", { action: actionLabel(a) }),
          detail: r.costs.join("\n"),
          buttons: [actionLabel(a), say("dialog.cancel")],
          defaultId: 0,
          cancelId: 1,
        });
        if (response !== 0) return;
      }
      const skipped = skippedText((await c.call(r.method, r.payload)) as WriteSeen);
      if (skipped.length > 0) dialog.showErrorBox(failed, skipped.join("\n"));
    } catch (e) {
      // Changed since the dry run: the queue's next record brings the
      // current offer.
      if (!isStale(e)) dialog.showErrorBox(failed, callFailureText(translate(), e));
    }
  };

  // Sleep when done, sent as it is: the core keeps it in memory, so it goes
  // in no all-or-nothing call and costs nothing to confirm.
  const switchSleep = async (a: Action, label: string) => {
    const { _tag, ...payload } = a.call;
    try {
      const r = (await core?.call(_tag, payload)) as WriteSeen | undefined;
      const skipped = r === undefined ? [] : skippedText(r);
      if (skipped.length > 0) dialog.showErrorBox(couldNot(label), skipped.join("\n"));
    } catch (e) {
      dialog.showErrorBox(couldNot(label), callFailureText(translate(), e));
    }
  };

  const render = () => {
    const ready = core !== undefined;
    const line = ready
      ? status.line
      : say(starting === "migrating" ? "tray.updatingDatabase" : "tray.starting");
    const toggleNow = status.toggle;
    const toggleLabel = status.toggleLabel ?? "";
    const update = status.update;
    const updateLabel = status.updateLabel ?? "";
    const restart = status.restart;
    const sleep = status.sleep;
    const now = shortcut.state();
    const hotkey = now._tag === "registered" ? accelerator(now.keys) : undefined;
    const seen = JSON.stringify([spoken(), line, ready, hotkey, toggleNow, update, restart, sleep]);
    if (tray !== undefined && seen !== menu) {
      menu = seen;
      tray.setToolTip(say("tray.tooltip", { line }));
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: line, enabled: false },
          { type: "separator" },
          { label: say("tray.open"), click: opts.show },
          {
            label: say("tray.downloadCopied"),
            enabled: ready,
            ...(hotkey === undefined ? {} : { accelerator: hotkey, registerAccelerator: false }),
            click: () => void downloadCopied("tray"),
          },
          ...(toggleNow === undefined
            ? []
            : [
                {
                  label: toggleLabel,
                  enabled: ready,
                  click: () => void carryOut(toggleNow),
                },
              ]),
          ...(sleep === undefined
            ? []
            : [
                {
                  label: sleep.label,
                  type: "checkbox" as const,
                  checked: sleep.on,
                  enabled: ready,
                  click: () => void switchSleep(sleep.action, sleep.label),
                },
              ]),
          ...(update === undefined
            ? []
            : [{ label: updateLabel, enabled: ready, click: () => void carryOut(update) }]),
          ...(restart === undefined
            ? []
            : [
                {
                  label: restart,
                  enabled: ready,
                  click: () =>
                    void opts
                      .restartToUpdate()
                      .catch((e: unknown) =>
                        dialog.showErrorBox(couldNot(restart), callFailureText(translate(), e)),
                      ),
                },
              ]),
          { type: "separator" },
          { label: say("tray.quit"), click: opts.quit },
        ]),
      );
    }
    for (const w of windows) progressOn(w);
  };

  const progressOn = (w: BrowserWindow) => {
    if (w.isDestroyed()) return void windows.delete(w);
    const p = core === undefined ? undefined : status.progress;
    if (p === undefined) w.setProgressBar(-1);
    else if (p === "indeterminate") w.setProgressBar(2, { mode: "indeterminate" });
    else w.setProgressBar(p, { mode: status.paused ? "paused" : "normal" });
  };

  // The shortcut the device's preferences name, while they turn it on;
  // keys the OS refused are told each time they are asked for: once, until
  // other keys, none or a new session with the core come between.
  const shortcut = hotkeyHolder(
    globalShortcut,
    () => void downloadCopied("hotkey"),
    (now) => {
      if (now._tag === "taken")
        notify(
          say("tray.shortcutTakenTitle"),
          say("tray.shortcutTaken", { keys: keysText(now.keys, process.platform) }),
        );
      opts.hotkeyChanged(now);
    },
    {
      // A Wayland session with the portal binds only after the user's act, so
      // GNOME's consent dialog comes only when asked for (hotkey.ts).
      gate: gateOf(
        process.platform,
        process.env,
        portalPresent(portalFiles, process.env),
        ozoneOf((name) => app.commandLine.getSwitchValue(name)),
        opts.xwayland,
        kwinKeys(process.env, portalFiles),
      ),
      ...(opts.hotkeyMemory.granted === undefined ? {} : { granted: opts.hotkeyMemory.granted }),
      remember: opts.hotkeyMemory.remember,
      forget: opts.hotkeyMemory.forget,
      caught: opts.hotkeyCaught,
    },
  );

  const told = happened(opts.closeTold);
  const closed = () => {
    if (told.yet()) return;
    // macOS asks its own question about notifications at the first one ever,
    // which covers it, so the next close tells again.
    if (process.platform !== "darwin" || notified.yet()) told.now();
    notify(
      say("tray.stillRunningTitle"),
      say("tray.stillRunning", {
        place:
          process.platform === "darwin"
            ? "menu_bar"
            : process.platform === "win32"
              ? "notification_area"
              : "tray",
      }),
    );
  };
  const needs = needsYou(notify);
  render();
  return {
    connect: (c) => {
      core = c;
      sleeper.connect(c);
      if (c === undefined) shortcut.use(undefined);
      render();
    },
    queue: (q) => {
      queueSeen = q;
      status = trayStatus(q);
      sleeper.queue(q);
      needs.notices(q.notices ?? []);
      render();
    },
    device: (d) => {
      const prefs = devicePrefs(d);
      needs.notifications(prefs.notifications);
      shortcut.use(prefs.hotkey);
      render();
    },
    needs: (t) => needs.task(t),
    needsNoMore: needs.left,
    closed,
    window: (w) => {
      windows.add(w);
      progressOn(w);
    },
    starting: (state) => {
      starting = state;
      render();
    },
    spoke: () => {
      status = trayStatus(queueSeen);
      render();
    },
    add: (call) => {
      const { _tag, ...payload } = call as { _tag?: unknown; inputs?: ReadonlyArray<object> };
      return send({ ...payload, inputs: payload.inputs ?? [] }, "explore");
    },
    hotkey: () => shortcut.state(),
    pauseHotkey: (paused) => shortcut.pause(paused),
    askHotkey: () => shortcut.ask(),
    tryHotkey: (trying) => shortcut.tryIt(trying),
    playing: sleeper.playing,
    interrupted: sleeper.interrupted,
    testNotification: () =>
      notify(say("tray.testNotificationTitle"), say("tray.testNotificationBody")),
  };
};

/** This computer's files, for the portal and KWin checks; what can't be read is none. */
const portalFiles: PortalFiles = {
  exists: fs.existsSync,
  list: (dir) => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return undefined;
    }
  },
  read: (file) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
  },
};

// An error box's title for an action that failed: `label` is the action's own words.
const couldNot = (label: string) =>
  say("tray.couldNot", { label: label.toLocaleLowerCase(spoken()) });

const isStale = (e: unknown) => e instanceof Refused && e.refusal["_tag"] === "stale";

/**
 * Whether this Linux desktop shows tray icons: a StatusNotifierItem host,
 * the session bus's `org.kde.StatusNotifierWatcher`, which Electron's tray
 * shows its icon through; GNOME has none without an extension.  False when
 * the bus can't be asked, so closing the window never leaves the app
 * running with no way back to it.  `dbus-send` by its full path, so no
 * folder on the PATH stands in for it.
 */
export const linuxShowsTray = () =>
  new Promise<boolean>((resolve) =>
    execFile(
      "/usr/bin/dbus-send",
      [
        "--session",
        "--print-reply",
        "--dest=org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus.NameHasOwner",
        "string:org.kde.StatusNotifierWatcher",
      ],
      { timeout: 2000 },
      (e, out) => resolve(e === null && /boolean true/.test(out)),
    ),
  );

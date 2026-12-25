// The shell journeys' main-process preload (app.journey.test.ts), loaded
// before the app's own code as Electron's `-r <file>`, so it is in place
// before the app's first dialog.  Plain CommonJS: `-r` requires it.
//
// The app's native dialogs (`dialog.showMessageBox`, `showErrorBox`) wait
// for a person, which a journey can't click.  Here each one is recorded as
// `{ message, detail, buttons }` and waits for the journey's answer instead:
//   await app.evaluate(() => globalThis.__dialog())        // the next one asked
//   await app.evaluate((_, b) => globalThis.__answer(b), "Restart")
// An error box answers nothing and returns at once.  A box the app closes
// through its `signal`, as when the window answers instead, is no longer
// open: `globalThis.__open()` counts the boxes still open.
//
// What the tray says, each time it changes: `globalThis.__tooltip()`.
// Each window the app shows, once, in `globalThis.__shown`, with whether a
// second launch had asked by then (`afterSecondLaunch`): counted at its
// first `show()` call or "show" event (below).
//
// Whether a window has painted its first frame: `globalThis.__painted(url)`
// resolves once the window whose address starts with `url` has, which is
// when Electron says "ready-to-show".  A window can be shown and loaded
// before that, and has nothing yet for `capturePage` to copy.
//
// Each notification the app shows, as `title: body`, in `globalThis.__told`,
// shown by the OS too; a click on the tray's icon: `globalThis.__clickTray()`.
//
// Chromium's own switches, which Electron takes only before the app's path,
// come from the environment: `JOURNEY_SWITCHES`, an object as JSON.
//
// `__dialog()` and `__tooltip()` resolve with the next one not yet taken,
// once there is one, so a journey waits on the event, never on time.

const { app, BrowserWindow, dialog, Notification, Tray } = require("electron");

for (const [name, value] of Object.entries(JSON.parse(process.env.JOURNEY_SWITCHES ?? "{}")))
  app.commandLine.appendSwitch(name, value);

// The things of one kind that happened, each taken once, in order.
const happenings = () => {
  const happened = [];
  const waiting = [];
  return {
    push: (x) => {
      const take = waiting.shift();
      if (take === undefined) happened.push(x);
      else take(x);
    },
    next: () =>
      happened.length > 0 ? Promise.resolve(happened.shift()) : new Promise((r) => waiting.push(r)),
  };
};

const dialogs = happenings();
// Every dialog asked, answered or not, for a failed journey to show.
globalThis.__asked = [];
const record = (d) => {
  globalThis.__asked.push(d);
  dialogs.push(d);
};
// The answers of the message boxes asked and not yet answered, oldest first.
const unanswered = [];
dialog.showMessageBox = (windowOrOptions, maybeOptions) => {
  const o = maybeOptions ?? windowOrOptions;
  const buttons = o.buttons ?? ["OK"];
  return new Promise((resolve) => {
    const box = { buttons, resolve };
    unanswered.push(box);
    record({ message: o.message, detail: o.detail, buttons });
    // Closed through its `signal`, it answers as Electron's does: as if
    // cancelled, with `cancelId`, else the first Cancel or No, else 0.
    // On macOS Electron's closes only a box on a window.
    if (process.platform === "darwin" && maybeOptions === undefined) return;
    o.signal?.addEventListener(
      "abort",
      () => {
        unanswered.splice(unanswered.indexOf(box), 1);
        const cancel = buttons.findIndex((b) => /^(cancel|no)$/i.test(b));
        resolve({ response: o.cancelId ?? Math.max(cancel, 0), checkboxChecked: false });
      },
      { once: true },
    );
  });
};
// How many message boxes are open: neither answered nor closed.
globalThis.__open = () => unanswered.length;
dialog.showErrorBox = (title, content) => record({ message: title, detail: content, buttons: [] });
globalThis.__dialog = dialogs.next;
// Answers the oldest message box still open with its button `label`.
globalThis.__answer = (label) => {
  const box = unanswered.shift();
  if (box === undefined) throw new Error(`No dialog is open to answer ${label}`);
  const response = box.buttons.indexOf(label);
  if (response < 0) throw new Error(`The dialog has no ${label}: ${box.buttons.join(", ")}`);
  box.resolve({ response, checkboxChecked: false });
};

const tooltips = happenings();
const setToolTip = Tray.prototype.setToolTip;
Tray.prototype.setToolTip = function (text) {
  globalThis.__clickTray = () => this.emit("click");
  tooltips.push(text);
  return setToolTip.call(this, text);
};
globalThis.__tooltip = tooltips.next;

globalThis.__told = [];
const notify = Notification.prototype.show;
Notification.prototype.show = function () {
  globalThis.__told.push(`${this.title}: ${this.body}`);
  return notify.call(this);
};

// Registered before the app's own listener, so it hears a second launch first.
let secondLaunch = false;
app.on("second-instance", () => (secondLaunch = true));

// Playwright's launch returns only once every window has a page, and on
// Windows the app makes one that never loads anything, to hear the end of
// the OS session (`quitOnSessionEnd`, main.ts).  A window that hasn't begun
// loading by the next turn loads a blank page; the app's own windows load
// theirs as they are made.  One a site opened is loaded by the page that opened
// it, a moment later, which a blank page would cancel.
app.on("browser-window-created", (_e, w) => {
  setImmediate(() => {
    if (w.isDestroyed()) return;
    const { webContents: page } = w;
    if (page.opener === null && page.getURL() === "" && !page.isLoading())
      void w.loadURL("about:blank");
  });
});

// On macOS whoever asks for the journeys (ARROXY_APP_TESTS_HERE=1) may be
// using the computer: the app runs as an accessory, with no Dock icon, and
// its windows are shown see-through without taking focus.  The page renders
// as it would.  Only through `show()`: every window the app makes starts
// hidden (`show: false`).
if (process.platform === "darwin") {
  // Before ready too: an app that starts regular shows its Dock icon until then.
  app.setActivationPolicy("accessory");
  void app.whenReady().then(() => app.setActivationPolicy("accessory"));
  BrowserWindow.prototype.show = function () {
    this.setOpacity(0);
    return this.showInactive();
  };
  BrowserWindow.prototype.focus = function () {};
}

// A window counts as shown at its first `show()` or its first "show" event,
// whichever comes first.  The event alone isn't enough: on macOS Electron
// emits it only once the window is visible on screen, which never happens
// while the display sleeps.  The event still catches the other ways a
// window shows, such as `showInactive()` or `maximize()`.
globalThis.__shown = [];
const shown = new WeakSet();
const showing = (w) => {
  if (shown.has(w)) return;
  shown.add(w);
  globalThis.__shown.push({ afterSecondLaunch: secondLaunch });
};
app.on("browser-window-created", (_e, w) => w.once("show", () => showing(w)));
const show = BrowserWindow.prototype.show;
BrowserWindow.prototype.show = function () {
  showing(this);
  return show.call(this);
};

const painted = new WeakSet();
app.on("browser-window-created", (_e, w) => w.once("ready-to-show", () => painted.add(w)));
globalThis.__painted = (url) => {
  const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(url));
  if (w === undefined) return Promise.reject(new Error(`no window at ${url}`));
  return painted.has(w) ? Promise.resolve() : new Promise((done) => w.once("ready-to-show", done));
};

// The window's toasts over Explore's page while it shows (`ExploreBridge`'s
// `toasts`, packages/client/src/explore.ts): a see-through view of the
// shell's own, stacked above the page in the same window, so the page
// plays on beneath them.  A view takes every click on it, see-through or
// not, so it is as big as the toasts' stack and no bigger: a click on a
// toast reaches the toast, one anywhere else the page.  Its page is the
// renderer's own `toasts.html`, so a toast looks as the window's own do;
// it hears what to show and tells back what became of each toast and how
// tall the stack is through a preload of its own (toastsPreload.cjs).
// A view the user never clicked has no keyboard, so the toasts' shortcut
// (Alt+T, as the window's own toasts take it), pressed in the window or the
// page, gives the layer the keyboard and its toasts the focus; Escape there,
// a press or a toast going gives it back to whichever had it before, the
// page while it still shows, else the window.  In the page, Alt+T while
// typing in a text field is the field's, on every system: Option+T types
// "†" on macOS, and a site may take Alt+T in its own fields.

import { fileURLToPath } from "node:url";
import { Option, Schema } from "effect";
import { type BrowserWindow, ipcMain, type WebContents, WebContentsView } from "electron";
import { ExploreToastEvent, type ExploreToasts } from "@arroxy/client/explore";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { layerBounds } from "./exploreRules.ts";

const preload = fileURLToPath(new URL("./toastsPreload.cjs", import.meta.url));

/**
 * The layer, made once the app is ready, its view made on the first toast.
 * `told` hears each press of a toast's button and each toast that went.
 */
export const toastLayer = (opts: {
  readonly window: () => BrowserWindow | undefined;
  readonly told: (e: ExploreToastEvent) => void;
}) => {
  let view: WebContentsView | undefined;
  let attached: BrowserWindow | undefined;
  let latest: ExploreToasts | undefined;
  // The stack's height in the layer's CSS pixels, as its page last said.
  let height = 0;
  // Whether Explore's page shows: the layer shows only over it.
  let over = false;
  // Whether the layer has the keyboard, as it says when it gets and loses
  // it: a window that isn't the OS's focused one has no focused view, yet
  // its views still pass the keyboard between them.
  let holds = false;
  // The watched one, the window's or the page's, that last had the keyboard.
  let from: WebContents | undefined;

  const lay = () => {
    const w = opts.window();
    if (view === undefined) return;
    const zoom = w?.webContents.getZoomFactor() ?? 1;
    const at =
      w === undefined || !over || latest === undefined || latest.items.length === 0
        ? undefined
        : // Until its page says how tall the stack is, a line: a hidden
          // page draws nothing, so it would never say.
          layerBounds(latest.bounds, Math.max(1, height), zoom, sizeOf(w));
    if (w === undefined || at === undefined) {
      // A hidden layer keeps no keyboard.
      giveBack();
      return view.setVisible(false);
    }
    // Added after the page, which shows before any toast goes over it, so
    // it lies above it.
    if (attached !== w) {
      w.contentView.addChildView(view);
      attached = w;
    }
    view.webContents.setZoomFactor(zoom);
    view.setBounds(at);
    view.setVisible(true);
  };
  const send = () => {
    if (view !== undefined && latest !== undefined)
      view.webContents.send("arroxy:toast-layer-show", latest);
  };
  const make = () => {
    const v = new WebContentsView({
      webPreferences: {
        preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Else it has the keyboard once its page loads, and what the user
        // was typing goes nowhere until the first toast is gone.
        focusOnNavigation: false,
      },
    });
    v.setBackgroundColor("#00000000");
    v.setVisible(false);
    const wc = v.webContents;
    // It shows the toasts and nothing else: no page of its own opens.
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    wc.on("focus", () => (holds = true));
    wc.on("blur", () => (holds = false));
    void wc.loadURL(`${RENDERER_ORIGIN}/toasts.html`);
    return v;
  };
  const fromLayer = (sender: Electron.WebContents) =>
    view !== undefined && sender === view.webContents;
  // The keyboard back to where it came from, when the layer has it.
  const giveBack = () => {
    if (!holds) return;
    const w = opts.window();
    if (over && from !== undefined && !from.isDestroyed()) from.focus();
    else if (w !== undefined && !w.isDestroyed()) w.webContents.focus();
  };
  // While the window isn't the OS's focused one, the layer holds no keyboard
  // to give back: giving it back would bring the window to the front over
  // the app the user went to, as a toast timing out there would.  Back in
  // the window, it holds it again if it kept it.
  const followed = new WeakSet<BrowserWindow>();
  const follow = (w: BrowserWindow) => {
    if (followed.has(w)) return;
    followed.add(w);
    w.on("blur", () => (holds = false));
    w.on("focus", () => (holds = view?.webContents.isFocused() ?? false));
    w.on("closed", () => (holds = false));
  };
  const take = () => {
    if (view === undefined || !view.getVisible()) return;
    view.webContents.focus();
    view.webContents.send("arroxy:toast-layer-focus");
  };
  // The toasts' shortcut, pressed where the keyboard is: the window or the
  // page.  `pressed` answers it.
  const watched = new WeakSet<WebContents>();
  const watch = (wc: WebContents, pressed: (e: Electron.Event) => void) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    wc.on("focus", () => (from = wc));
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown" || !input.alt || input.code !== "KeyT") return;
      if (view === undefined || !view.getVisible()) return;
      from = wc;
      pressed(e);
    });
  };
  // The window's own toasts take Alt+T wherever its keyboard is, text
  // fields too, and so does the layer in the window.
  const inWindow = (e: Electron.Event) => {
    e.preventDefault();
    take();
  };
  // A page's key can't be held while its page is asked where its keyboard
  // is, so it goes on to the page, and the layer takes the keyboard after it
  // only if no text field had it and the keyboard hasn't moved since.
  const inPage = (wc: WebContents) => () => {
    void (wc.focusedFrame ?? wc.mainFrame).executeJavaScript(typing).then(
      (t) => t === false && from === wc && take(),
      () => {},
    );
  };
  ipcMain.on("arroxy:toast-layer-ready", (e) => {
    if (fromLayer(e.sender)) send();
  });
  ipcMain.on("arroxy:toast-layer-height", (e, h: unknown) => {
    if (!fromLayer(e.sender) || typeof h !== "number" || !Number.isFinite(h)) return;
    height = h;
    lay();
  });
  ipcMain.on("arroxy:toast-layer", (e, told: unknown) => {
    if (!fromLayer(e.sender)) return;
    const event = Option.getOrUndefined(Schema.decodeUnknownOption(ExploreToastEvent)(told));
    if (event === undefined) return;
    giveBack();
    opts.told(event);
  });
  ipcMain.on("arroxy:toast-layer-leave", (e) => {
    if (fromLayer(e.sender)) giveBack();
  });

  return {
    /** Shows these toasts over the page while it shows; none hides the layer. */
    show: (t: ExploreToasts) => {
      latest = t;
      if (view === undefined && t.items.length > 0) view = make();
      send();
      lay();
    },
    /** Whether Explore's page shows now: the layer shows only over it. */
    over: (shown: boolean) => {
      over = shown;
      if (!shown) giveBack();
      // From before the first toast, so the keyboard goes back to the window
      // when it had it last, not the page.
      const w = opts.window();
      if (shown && w !== undefined) {
        watch(w.webContents, inWindow);
        follow(w);
      }
      lay();
    },
    /**
     * Forgets the toasts it was given, as when the Explore screen goes or
     * the window reloads: the window sends its own again once it shows the
     * page.
     */
    clear: () => {
      over = false;
      giveBack();
      if (latest !== undefined) latest = { ...latest, items: [] };
      send();
      lay();
    },
    /** Hears the toasts' shortcut in `wc` too, such as the page's. */
    watch: (wc: WebContents) => watch(wc, inPage(wc)),
  };
};

// Whether a text field has the keyboard in the frame it runs in, one in an
// open shadow root too, as a site's own search box may keep its field.
const typing = `(() => {
  let e = document.activeElement;
  while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
  if (e instanceof HTMLInputElement)
    return !["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"].includes(e.type);
  return e instanceof HTMLTextAreaElement || (e instanceof HTMLElement && e.isContentEditable);
})()`;

const sizeOf = (w: BrowserWindow) => {
  const [width = 0, height = 0] = w.getContentSize();
  return { width, height };
};

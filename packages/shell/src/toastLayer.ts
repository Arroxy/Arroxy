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
// a press or a toast going gives it back to the window.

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
      watch(w.webContents);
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
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    v.setBackgroundColor("#00000000");
    v.setVisible(false);
    const wc = v.webContents;
    // It shows the toasts and nothing else: no page of its own opens.
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    void wc.loadURL(`${RENDERER_ORIGIN}/toasts.html`);
    return v;
  };
  const fromLayer = (sender: Electron.WebContents) =>
    view !== undefined && sender === view.webContents;
  // The keyboard back to the window, when the layer has it.
  const giveBack = () => {
    const w = opts.window();
    if (view?.webContents.isFocused() && w !== undefined && !w.isDestroyed()) w.webContents.focus();
  };
  // The toasts' shortcut, pressed where the keyboard is: the window or the page.
  const watched = new WeakSet<WebContents>();
  const watch = (wc: WebContents) => {
    if (watched.has(wc)) return;
    watched.add(wc);
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown" || !input.alt || input.code !== "KeyT") return;
      if (view === undefined || !view.getVisible()) return;
      e.preventDefault();
      view.webContents.focus();
      view.webContents.send("arroxy:toast-layer-focus");
    });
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
    watch: (wc: WebContents) => watch(wc),
  };
};

const sizeOf = (w: BrowserWindow) => {
  const [width = 0, height = 0] = w.getContentSize();
  return { width, height };
};

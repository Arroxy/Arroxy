// The renderer's window: served from the renderer's privileged custom
// scheme, with the one preload that proves the page to the daemon
// (ARCHITECTURE.md, Security, "A browser runs the same handshake").  The
// page gets only the client's proof, which the shell makes after checking
// the daemon's own, and only a frame the shell itself serves the renderer
// in may ask.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  ipcMain,
  net,
  protocol,
  shell,
  type WebFrameMain,
} from "electron";
import type { ShellBridge } from "@arroxy/client/bridge";
import type { ExploreBridge, ExploreToastEvent } from "@arroxy/client/explore";
import type { Endpoint } from "@arroxy/client/websocket";
import { tokenProver } from "@arroxy/client/session";
import { RENDERER_ORIGIN, RENDERER_SCHEME } from "@arroxy/contract/handshake";
import { readDiscovery } from "@arroxy/os/discovery";
import { runsTranslated } from "@arroxy/os/translated";
import { webPage } from "./opening.ts";
import { failureSaid } from "./say.ts";

// Before the app is ready: the scheme is a standard, secure origin of its own.
export const registerScheme = () =>
  protocol.registerSchemesAsPrivileged([
    {
      scheme: RENDERER_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
  ]);

// Shown until a renderer is built into `folder` (`packages/renderer`).
const NO_RENDERER =
  "<!doctype html><meta charset=utf-8><title>Arroxy</title><p>Arroxy is running. Its window isn't built yet.";

/**
 * Serves the renderer's built files from `folder` on its scheme, once the
 * app is ready, and answers the preload's calls: `prove` for the daemon of
 * `dataFolder`, whose discovery file holds the token, and `endpoint`, the
 * address the page reaches the daemon at, as `endpoint()` says now: the page
 * asks before each connect, so it reconnects after the daemon restarts.
 * It also answers `translated`, whether the app runs translated, which the
 * page's waits for the daemon follow.
 */
export const serveRenderer = (
  folder: string,
  dataFolder: string,
  endpoint: () => Promise<Endpoint>,
) => {
  const root = path.resolve(folder);
  protocol.handle(RENDERER_SCHEME, (request) => {
    const url = new URL(request.url);
    if (originOf(url) !== RENDERER_ORIGIN) return new Response(null, { status: 404 });
    const file = path.join(root, decodeURIComponent(url.pathname));
    if (file !== root && !file.startsWith(root + path.sep))
      return new Response(null, { status: 404 });
    const index = path.join(root, "index.html");
    if (!fs.existsSync(index))
      return new Response(NO_RENDERER, { headers: { "content-type": "text/html" } });
    const served = fs.existsSync(file) && fs.statSync(file).isFile() ? file : index;
    return net.fetch(pathToFileURL(served).toString());
  });
  // The token never leaves this process: the page sends the nonces and the
  // daemon's proof, and gets back only the client's, or "proof_failed".
  answerRenderer("arroxy:prove", async (proof) => {
    const token = readDiscovery(dataFolder)?.token;
    if (token === undefined) throw new Error("No daemon has written a discovery file");
    const p = proof as Record<string, unknown>;
    return tokenProver(token).prove({
      kind: String(p["kind"]),
      clientNonce: String(p["clientNonce"]),
      daemonNonce: String(p["daemonNonce"]),
      daemonMac: String(p["daemonMac"]),
    });
  });
  answerRenderer("arroxy:endpoint", endpoint);
  answerRenderer("arroxy:translated", async () => runsTranslated());
};

// A channel that answers several members, by its first argument: one
// function per member, the member's name before its own arguments.
type Ops<T> = {
  [K in keyof T]: T[K] extends (...a: infer A) => infer R ? (op: K, ...a: A) => R : never;
}[keyof T];

// The channels `answerMembers` answers: each as the bridge object whose
// members it serves, the member's name first on the wire.
type Members = {
  readonly "arroxy:command": ShellBridge["command"];
  readonly "arroxy:app": Omit<ShellBridge["app"], "on">;
  readonly "arroxy:opens": ShellBridge["opens"];
  readonly "arroxy:explore": Omit<ExploreBridge, "on" | "onToast" | "onAdd">;
};

// The channels `answerRenderer` answers: each as the one member it serves.
type Single = {
  readonly "arroxy:prove": ShellBridge["prover"]["prove"];
  readonly "arroxy:endpoint": ShellBridge["endpoint"];
  readonly "arroxy:translated": ShellBridge["translated"];
  readonly "arroxy:update": ShellBridge["update"]["install"];
  readonly "arroxy:pick": ShellBridge["pick"];
  readonly "arroxy:reveal": ShellBridge["reveal"];
  readonly "arroxy:show-logs": ShellBridge["showLogs"];
  readonly "arroxy:install-tool": ShellBridge["installTool"];
  readonly "arroxy:tray": ShellBridge["tray"];
  readonly "arroxy:login-off": ShellBridge["login"]["switchedOff"];
  readonly "arroxy:hotkey": ShellBridge["hotkey"]["state"];
  readonly "arroxy:hotkey-pause": ShellBridge["hotkey"]["pause"];
  readonly "arroxy:hotkey-ask": ShellBridge["hotkey"]["ask"];
  readonly "arroxy:hotkey-try": ShellBridge["hotkey"]["tryIt"];
  readonly "arroxy:notifications-test": ShellBridge["notifications"]["test"];
  readonly "arroxy:notifications-settings": ShellBridge["notifications"]["openSettings"];
  readonly "arroxy:playing": ShellBridge["playing"];
  readonly "arroxy:versions": ShellBridge["versions"];
  readonly "arroxy:no-graphics": ShellBridge["noGraphics"];
  readonly "arroxy:capture": ShellBridge["captureWindow"];
  // The page started listening to the clipboard watch (`clipboard.on`).
  readonly "arroxy:clipboard-listen": () => Promise<void>;
  // The page started listening to what the system has the app open (`outside.on`).
  readonly "arroxy:outside-listen": () => Promise<void>;
  readonly "arroxy:outside-done": ShellBridge["outside"]["done"];
};

/**
 * The preload's channels to the main process, each as the `ShellBridge`
 * member, or members, it answers: what the preload sends on it and what it
 * promises the page back.  The preload and the handlers both read it, so a
 * channel's answer can't drift from its member's type.
 */
export type Channels = Single & { readonly [C in keyof Members]: Ops<Members[C]> };

// What a handler for bridge member `F` may return: its promised value, or a
// promise of it.
type Answer<F> = F extends (...a: never) => infer R ? Awaited<R> | Promise<Awaited<R>> : never;

// Answers `channel` for the renderer's own window only: its top frame, in
// the window's own page, never in a view inside it, such as Explore's toast
// layer, which shows the renderer's origin too.  Every failure leaves here
// in the window's language (`failureSaid`), the one place a shell failure
// is worded for it.
const handle = (channel: keyof Channels, handler: (...args: ReadonlyArray<unknown>) => unknown) =>
  ipcMain.handle(channel, async (event, ...args: ReadonlyArray<unknown>) => {
    if (
      !isRenderer(event.senderFrame) ||
      BrowserWindow.fromWebContents(event.sender)?.webContents !== event.sender
    )
      throw new Error("Only Arroxy's own window may ask");
    try {
      return await handler(...args);
    } catch (e) {
      throw failureSaid(e);
    }
  });

/**
 * Answers the preload's `channel` with `handler`, for the renderer's own
 * window only: a shell verb the page asks for, such as a native dialog.
 * The handler checks its arguments, which come from the page, and answers
 * what the channel's member promises.
 */
export const answerRenderer = <C extends keyof Single>(
  channel: C,
  handler: (...args: ReadonlyArray<unknown>) => Answer<Single[C]>,
) => handle(channel, handler);

/**
 * `answerRenderer` for a channel serving a bridge object's members: one
 * handler per member, by name, each answering what its own member
 * promises.  A name the object has no member for rejects, saying so.
 */
export const answerMembers = <C extends keyof Members>(
  channel: C,
  handlers: {
    readonly [K in keyof Members[C]]: (...args: ReadonlyArray<unknown>) => Answer<Members[C][K]>;
  },
) =>
  handle(channel, (member, ...args) => {
    if (typeof member !== "string" || !Object.hasOwn(handlers, member))
      throw new Error(`${channel} has no ${String(member)}`);
    return (handlers as Record<string, (...a: ReadonlyArray<unknown>) => unknown>)[member]!(
      ...args,
    );
  });

// What a bridge object's `on` hands its listener.
type Heard<B> = B extends { readonly on: (f: (payload: infer P) => void) => unknown } ? P : never;

/**
 * What the shell tells its window unasked, by channel, each as what the
 * bridge member's `on` hands its listener: `tellRenderer` sends it and the
 * preload hears it, so a payload can't drift from its member's type.
 */
export type Told = {
  readonly "arroxy:app-question": Heard<ShellBridge["app"]>;
  // The app applied Start at login: no payload.
  readonly "arroxy:login-applied": undefined;
  readonly "arroxy:hotkey-state": Heard<ShellBridge["hotkey"]>;
  // A press of the shortcut while the wizard tries it: no payload.
  readonly "arroxy:hotkey-caught": undefined;
  readonly "arroxy:explore-state": Heard<ExploreBridge>;
  readonly "arroxy:explore-toast": ExploreToastEvent;
  // An `add` call for the window to send.
  readonly "arroxy:explore-add": unknown;
  readonly "arroxy:clipboard": Heard<ShellBridge["clipboard"]>;
  readonly "arroxy:outside": Heard<ShellBridge["outside"]>;
  readonly "arroxy:menu": Heard<ShellBridge["menu"]>;
};

/**
 * Sends `payload` on `channel` to the renderer's `window`, whose preload hands
 * it to the bridge member's `on` listeners; nothing when there is no window
 * or it is destroyed.
 */
export const tellRenderer = <C extends keyof Told>(
  window: BrowserWindow | undefined,
  channel: C,
  payload: Told[C],
) => {
  if (window !== undefined && !window.isDestroyed()) window.webContents.send(channel, payload);
};

// A URL's scheme and host: Node's `URL` gives a scheme it doesn't know the
// opaque origin "null".
const originOf = (url: URL | string) => {
  const u = typeof url === "string" ? URL.parse(url) : url;
  return u === null ? undefined : `${u.protocol}//${u.host}`;
};

// The renderer's own top frame, never a frame inside it.
const isRenderer = (frame: WebFrameMain | null) =>
  frame !== null && frame.parent === null && originOf(frame.url) === RENDERER_ORIGIN;

const preload = fileURLToPath(new URL("./preload.cjs", import.meta.url));

/**
 * The renderer's window, not yet shown.  It opens as it was left: its size,
 * its place (which Wayland tells no app and lets none choose) and whether it
 * was maximised, which Electron keeps under `name` in the profile's `Local
 * State` and fits to the screens there now.  Electron doesn't keep that it was
 * maximised when it ends full screen, nor minimised, which maximised.ts
 * keeps.  1100 by 760 until it was left once, or when what was kept can't be
 * read.  `look`: how the system draws it (buttons.ts).
 */
export const rendererWindow = (icon: string, look: BrowserWindowConstructorOptions) => {
  const window = new BrowserWindow({
    ...look,
    icon,
    name: "main",
    windowStatePersistence: true,
    width: 1100,
    height: 760,
    // No narrower: placeholders are held to fit here (renderer/test/screens/pseudo.ts).
    minWidth: 640,
    show: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  // Nothing opens inside the window: a web page it opens, such as the
  // release notes or an item's own page at its site, opens in the system
  // browser, and anything else nowhere.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (webPage(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (e, url) => {
    if (originOf(url) !== RENDERER_ORIGIN) e.preventDefault();
  });
  // Electron keeps full screen with the rest.  On Windows and Linux the app
  // goes full screen only for a page in Explore, such as for a video, and
  // nothing here leaves it without that page, so the window leaves it as it
  // opens.  It arrives
  // with the window, before its own page has loaded.
  if (process.platform !== "darwin") {
    const leave = () => void setImmediate(() => window.setFullScreen(false));
    window.once("enter-full-screen", leave);
    window.webContents.once("did-finish-load", () => window.off("enter-full-screen", leave));
  }
  void window.loadURL(`${RENDERER_ORIGIN}/`);
  return window;
};

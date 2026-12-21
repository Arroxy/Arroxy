// The toast layer's preload (toastLayer.ts): hands its page, the
// renderer's own `toasts.html`, the toasts to show and the keyboard when
// the toasts' shortcut asks for it, and tells the shell what became of each
// toast, how tall their stack is, and when the keyboard goes back.  Nothing
// else: no prover and none of the shell's verbs.
// Sandboxed preloads load no modules and no TypeScript: plain CommonJS,
// checked against the client root's `ToastLayerBridge`.
// @ts-check
/** @import { ToastLayerBridge } from "@arroxy/client/explore" */

const { contextBridge, ipcRenderer } = require("electron");

/** @type {(channel: string, f: (payload: any) => void) => () => void} */
const listen = (channel, f) => {
  /** @param {unknown} _e @param {any} payload */
  const heard = (_e, payload) => f(payload);
  ipcRenderer.on(channel, heard);
  return () => ipcRenderer.removeListener(channel, heard);
};

/** @satisfies {ToastLayerBridge} */
const toastLayer = {
  // Tells the shell the page listens, so toasts sent before it did come.
  on: (f) => {
    const stop = listen("arroxy:toast-layer-show", f);
    ipcRenderer.send("arroxy:toast-layer-ready");
    return stop;
  },
  tell: (e) => ipcRenderer.send("arroxy:toast-layer", e),
  height: (h) => ipcRenderer.send("arroxy:toast-layer-height", h),
  focus: (f) => listen("arroxy:toast-layer-focus", () => f()),
  leave: () => ipcRenderer.send("arroxy:toast-layer-leave"),
};

contextBridge.exposeInMainWorld("toastLayer", toastLayer);

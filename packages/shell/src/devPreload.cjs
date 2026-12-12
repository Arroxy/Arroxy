// A checkout's app's second preload, registered by devMenu.ts and never
// shipped: it gives the renderer's own window `arroxyDev.sheet`, which
// starts the contact sheet's server on its first ask and answers its
// address (`pnpm dev sheet`, packages/renderer/dev/catalog/sheet.ts).  The
// renderer shows its Scenarios item only where this exists.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

// The window's own page and no other (RENDERER_ORIGIN, contract/handshake.ts).
if (globalThis.location.origin === "arroxy-app://renderer") {
  contextBridge.exposeInMainWorld("arroxyDev", {
    sheet: () => ipcRenderer.invoke("arroxy-dev:sheet"),
  });
}

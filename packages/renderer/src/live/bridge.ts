// The desktop app's shell as its preload hands it to this window
// (`ShellBridge`, packages/client/src/bridge.ts); undefined in a browser.
// The window's one read of it, so what the window uses is what the preload
// types.
import type { ShellBridge } from "@arroxy/client/bridge";

export const bridge = (): ShellBridge | undefined =>
  (globalThis as { arroxyShell?: ShellBridge }).arroxyShell;

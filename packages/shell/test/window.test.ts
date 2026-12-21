// What the window hears when something it asks the desktop app for fails
// (window.ts, `answerMembers`): why, in the language the app speaks.

import { expect, it, vi } from "vitest";
import { ConnectError } from "@arroxy/client/session";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";

type Handler = (event: object, ...args: ReadonlyArray<unknown>) => Promise<unknown>;
const handlers = new Map<string, Handler>();
// The window's own page, as Electron names the frame and page that ask.
const page = {};
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => ({ webContents: sender }) },
  ipcMain: { handle: (channel: string, f: Handler) => void handlers.set(channel, f) },
  net: {},
  protocol: {},
  shell: {},
}));

const { answerMembers } = await import("../src/window.ts");
const { speak } = await import("../src/say.ts");

// Hand-written, modeled on Node's `fs.symlink` refused by the OS while the
// `arroxy` command is installed, and on a core lost under a call.
const denied = Object.assign(new Error("EACCES: permission denied, symlink"), {
  code: "EACCES",
  syscall: "symlink",
  path: "/opt/arroxy/cli",
  dest: "/usr/local/bin/arroxy",
});
const closed = new ConnectError({ code: "closed", message: "The daemon closed the connection" });

it("a failure of what the window asks the desktop app for reaches the window in the language the app speaks", async () => {
  answerMembers("arroxy:command", {
    state: () => Promise.reject(closed),
    install: () => {
      throw denied;
    },
    remove: () => Promise.reject(closed),
    host: () => Promise.reject(closed),
    addTo: () => Promise.reject(closed),
  });
  const ask = (member: string) =>
    handlers.get("arroxy:command")!(
      { senderFrame: { parent: null, url: `${RENDERER_ORIGIN}/` }, sender: page },
      member,
    ).then(
      () => "answered",
      (e: Error) => e.message,
    );
  speak("en", []);
  expect([await ask("install"), await ask("state")]).toEqual([
    "Arroxy doesn't have permission to use /usr/local/bin/arroxy",
    "The core closed the connection",
  ]);
  speak("de", []);
  const de = await ask("state");
  speak("en", []);
  expect(de).toBe("Der Kern hat die Verbindung geschlossen");
});

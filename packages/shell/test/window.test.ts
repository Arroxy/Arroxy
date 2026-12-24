// What the window hears when something it asks the desktop app for fails
// (window.ts, `answerMembers`): why, in the language the app speaks; and
// where a page the window opens or goes to ends up (`rendererWindow`).

import { expect, it, vi } from "vitest";
import { ConnectError } from "@arroxy/client/session";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";

type Handler = (event: object, ...args: ReadonlyArray<unknown>) => Promise<unknown>;
const handlers = new Map<string, Handler>();
// The window's own page, as Electron names the frame and page that ask.
const page = {};
// Hand-written, modeled on Electron's: the window the shell makes, with what
// its page's open and navigate handlers are, and what went to the system browser.
type Opened = { readonly action: string };
type Open = (d: { readonly url: string }) => Opened;
type Navigate = (e: { preventDefault: () => void }, url: string) => void;
const made: { open?: Open; navigate?: Navigate } = {};
const external: Array<string> = [];
vi.mock("electron", () => ({
  BrowserWindow: Object.assign(
    function () {
      return {
        webContents: {
          setWindowOpenHandler: (f: Open) => void (made.open = f),
          on: (event: string, f: Navigate) =>
            void (event === "will-navigate" && (made.navigate = f)),
          once: () => undefined,
        },
        once: () => undefined,
        loadURL: () => Promise.resolve(),
      };
    },
    { fromWebContents: (sender: unknown) => ({ webContents: sender }) },
  ),
  ipcMain: { handle: (channel: string, f: Handler) => void handlers.set(channel, f) },
  net: {},
  protocol: {},
  shell: { openExternal: (url: string) => (external.push(url), Promise.resolve()) },
}));

const { answerMembers, rendererWindow } = await import("../src/window.ts");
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

it("a web page the window opens goes to the system browser, and nothing else opens or loads in the window", () => {
  rendererWindow("icon.png", {});
  const open = (url: string) => made.open!({ url });
  expect(open("https://github.com/Arroxy/arroxy")).toEqual({ action: "deny" });
  expect(open("http://example.com/notes")).toEqual({ action: "deny" });
  expect(open("file:///etc/passwd")).toEqual({ action: "deny" });
  expect(open("javascript:alert(1)")).toEqual({ action: "deny" });
  expect(external).toEqual(["https://github.com/Arroxy/arroxy", "http://example.com/notes"]);
  const stopped = (url: string) => {
    let prevented = false;
    made.navigate!({ preventDefault: () => void (prevented = true) }, url);
    return prevented;
  };
  expect(stopped(`${RENDERER_ORIGIN}/settings`)).toBe(false);
  expect(stopped("https://github.com/Arroxy/arroxy")).toBe(true);
  expect(external).toHaveLength(2);
});

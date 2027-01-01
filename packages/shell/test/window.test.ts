// What the window hears when something it asks the desktop app for fails
// (window.ts, `answerMembers`): why, in the language the app speaks; and
// where a page the window opens or goes to ends up (`rendererWindow`).

import { expect, it, vi } from "vitest";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";

type Handler = (event: object, ...args: ReadonlyArray<unknown>) => Promise<unknown>;
const handlers = new Map<string, Handler>();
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

const { rendererWindow } = await import("../src/window.ts");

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

// The app's own menu: on macOS, Arroxy, Edit, Window and Help; on Windows
// and Linux none, so Electron's default menu (Reload, developer tools, a
// bar inside the window) never ships.  A checkout's app adds its dev menu
// (devMenu.ts) on every system.  Zoom has no menu item: Ctrl/⌘ with
// + or − is the window's own key handling, which drives the one zoom.
// Its words follow the language the shell speaks (say.ts); the shell builds the
// menu again when that changes.  Items that are Electron roles keep Electron's
// own words, which the app's bundle localizes only where it declares the language.

import { Menu, type MenuItemConstructorOptions } from "electron";
import { APP_LINKS } from "@arroxy/client/appLinks";
import { say } from "./say.ts";

/** Where a menu item sends the window. */
export type MenuGo = "about" | "settings" | "feedback" | "notes";

export interface MenuActions {
  /** Shows the window at `go`. */
  readonly go: (go: MenuGo) => void;
  readonly quit: () => void;
  readonly open: (url: string) => void;
  /** Whether the core takes feedback: Help has Feedback only then, as the window's sidebar. */
  readonly feedback: boolean;
}

/**
 * The menu's template for `platform`, with `dev`, a checkout's own menu, before
 * Window on macOS and alone elsewhere; undefined where the app has no menu.
 */
export const menuTemplate = (
  platform: NodeJS.Platform,
  name: string,
  a: MenuActions,
  dev?: MenuItemConstructorOptions,
): ReadonlyArray<MenuItemConstructorOptions> | undefined => {
  if (platform !== "darwin") return dev === undefined ? undefined : [dev];
  return [
    {
      label: name,
      submenu: [
        { label: say("menu.about", { name }), click: () => a.go("about") },
        { type: "separator" },
        {
          label: say("menu.settings"),
          accelerator: "Cmd+,",
          click: () => a.go("settings"),
        },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { label: say("menu.quit", { name }), accelerator: "Cmd+Q", click: a.quit },
      ],
    },
    {
      label: say("menu.edit"),
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    ...(dev === undefined ? [] : [dev]),
    {
      // Electron's `windowMenu` has no Close on macOS, so ⌘W would do nothing.
      role: "window",
      submenu: [
        { role: "close" },
        { type: "separator" },
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        { role: "front" },
      ],
    },
    {
      role: "help",
      submenu: [
        ...(a.feedback ? [{ label: say("menu.feedback"), click: () => a.go("feedback") }] : []),
        { label: "Discord", click: () => a.open(APP_LINKS.discord) },
        { label: "Telegram", click: () => a.open(APP_LINKS.telegram) },
        { label: say("menu.whatsNew"), click: () => a.go("notes") },
      ],
    },
  ];
};

/** Whether the core's answer to `get feedback` is its record, absent where it takes no feedback. */
export const takesFeedback = (answer: unknown): boolean =>
  (answer as { readonly _tag?: unknown } | undefined)?._tag === "feedback";

/** Sets the app's menu: the template where there is one, else none at all. */
export const appMenu = (name: string, a: MenuActions, dev?: MenuItemConstructorOptions) => {
  const t = menuTemplate(process.platform, name, a, dev);
  return t === undefined ? null : Menu.buildFromTemplate([...t]);
};

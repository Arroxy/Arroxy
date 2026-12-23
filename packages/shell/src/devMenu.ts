// A checkout's app's Scenarios menu: main.ts loads this module from the
// checkout by its path, so no package holds it or the scenarios it names.
// Each dev scenario, listed under its area or picked by sight from Show all
// scenarios…, the contact sheet in a window of its own, opens in an app of
// its own through `pnpm dev app` (packages/dev/src/app.ts).  An app on a scenario's data folder names its
// scenario in the menu and its window's title, and offers Reset, which
// builds the scenario anew and opens it again: this app ends as its core is
// stopped for that.  Light or dark sets what the system's look reads in this
// app, for a window that follows the system.

import { spawn } from "@arroxy/os/spawn";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  nativeTheme,
  session,
} from "electron";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { closeWarning, scenarioCores, scenariosFolder } from "@arroxy/dev/app";
import { checkout } from "@arroxy/dev/logged";
import { areas, scenarios } from "@arroxy/dev/scenarios";

/** The scenario whose data folder `dataFolder` is; undefined for any other folder. */
export const scenarioOf = (dataFolder: string): string | undefined => {
  const [name, data, ...more] = path.relative(scenariosFolder, dataFolder).split(path.sep);
  return name !== undefined && data === "data" && more.length === 0 && scenarios[name] !== undefined
    ? name
    : undefined;
};

/**
 * Whether closing the window of the app on `dataFolder` ends the app: a
 * scenario's does, with its core, so no scenario stays running unseen; any
 * other app keeps the product's own close.
 */
export const quitsOnClose = (dataFolder: string): boolean => scenarioOf(dataFolder) !== undefined;

// Runs `pnpm dev app` for `name` on the checkout's Node, on its own, so it
// outlives this app when a Reset ends it; says what went wrong if this app
// is still there to.  Opening one past the scenarios that run at once asks
// first, naming what it closes.
const open = async (name: string, reset: boolean) => {
  const warning = closeWarning(scenarioCores(), name, reset);
  if (warning !== undefined) {
    const { response } = await dialog.showMessageBox({
      type: "warning",
      message: `Open ${name}?`,
      detail: warning,
      buttons: ["Open", "Cancel"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return;
  }
  const log = path.join(scenariosFolder, "app.log");
  fs.mkdirSync(scenariosFolder, { recursive: true });
  const out = fs.openSync(log, "a");
  const from = fs.fstatSync(out).size;
  const child = spawn(
    "node",
    [
      path.join(checkout, "scripts", "dev.ts"),
      "app",
      "--scenario",
      name,
      ...(reset ? ["--reset"] : []),
    ],
    {
      cwd: checkout,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", out, out],
      env: { ...process.env, ...(reset ? { ARROXY_DEV_AFTER_PID: String(process.pid) } : {}) },
    },
  );
  fs.closeSync(out);
  const failed = (why: string) =>
    dialog.showErrorBox(`The scenario ${name} didn't open`, `${why}\n\nThe whole log: ${log}`);
  child.once("error", (e) => failed(`pnpm dev app needs Node on this app's PATH: ${e.message}`));
  child.once("exit", (code, signal) => {
    if (code === 0) return;
    const said = fs.readFileSync(log, "utf8").slice(from).trim();
    failed(said === "" ? `pnpm dev app ended with ${endedWith(code, signal)}` : said);
  });
};

const escaped = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${String(c.charCodeAt(0))};`);

// How a process ended, as an exit code or the signal that killed it, which leaves no code.
const endedWith = (code: number | null, signal: NodeJS.Signals | null) =>
  signal === null ? `exit code ${String(code)}` : `the signal ${signal}`;

/**
 * The page the sheet's window shows once its server has ended, in place of a
 * page nothing answers for: that it ended, how, and where its log is.
 */
export const sheetEndedPage = (
  log: string,
  code: number | null,
  signal: NodeJS.Signals | null = null,
): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><title>All scenarios</title>` +
      `<meta name="color-scheme" content="light dark"><body style="font:14px system-ui;margin:2rem">` +
      `<h1 style="font-size:1.1rem">The scenarios' server ended</h1>` +
      `<p>pnpm dev sheet ended with ${escaped(endedWith(code, signal))}. Its log is <code>${escaped(log)}</code>.</p>` +
      `<p>Close this window and choose Show all scenarios… again to start it.</p>`,
  )}`;

// The address of the contact sheet's server (`pnpm dev sheet --attached`,
// packages/renderer/dev/catalog/sheet.ts), started on the first Show all
// scenarios…; it ends with this app, as its input closes.
let sheetAddress: Promise<string> | undefined;
const sheetServer = (): Promise<string> => {
  sheetAddress ??= new Promise<string>((done, fail) => {
    const log = path.join(scenariosFolder, "sheet.log");
    fs.mkdirSync(scenariosFolder, { recursive: true });
    const err = fs.openSync(log, "a");
    const child = spawn("node", [path.join(checkout, "scripts", "dev.ts"), "sheet", "--attached"], {
      cwd: checkout,
      windowsHide: true,
      stdio: ["pipe", "pipe", err],
    });
    fs.closeSync(err);
    let said = "";
    child.stdout?.on("data", (b: Buffer) => {
      said += b.toString("utf8");
      const address = /Every scenario: (\S+)/.exec(said)?.[1];
      if (address !== undefined) done(address);
    });
    child.once("error", (e) => {
      sheetAddress = undefined;
      fail(new Error(`pnpm dev sheet needs Node on this app's PATH: ${e.message}`));
    });
    child.once("exit", (code, signal) => {
      sheetAddress = undefined;
      if (sheetWindow !== undefined && !sheetWindow.isDestroyed())
        void sheetWindow.loadURL(sheetEndedPage(log, code, signal));
      fail(new Error(`pnpm dev sheet ended with ${endedWith(code, signal)}. Its log: ${log}`));
    });
  });
  return sheetAddress;
};

let sheetWindow: BrowserWindow | undefined;
// Shows the contact sheet in a window of its own: a page of the sheet's
// server, which goes nowhere else and opens no other window.
const showAll = async () => {
  if (sheetWindow !== undefined) {
    sheetWindow.show();
    sheetWindow.focus();
    return;
  }
  let address: string;
  try {
    address = await sheetServer();
  } catch (e) {
    dialog.showErrorBox("All scenarios didn't open", e instanceof Error ? e.message : String(e));
    return;
  }
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "All scenarios",
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  sheetWindow = window;
  window.on("closed", () => (sheetWindow = undefined));
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (e, to) => {
    if (new URL(to).origin !== new URL(address).origin) e.preventDefault();
  });
  window.once("ready-to-show", () => window.show());
  void window.loadURL(address);
};

const LOOKS = [
  ["system", "As the system"],
  ["light", "Light"],
  ["dark", "Dark"],
] as const;

/** The Scenarios menu of the app on `dataFolder`. */
export const scenariosMenu = (dataFolder: string): MenuItemConstructorOptions => {
  const current = scenarioOf(dataFolder);
  return {
    label: "Scenarios",
    submenu: [
      { label: "Show all scenarios…", click: () => void showAll() },
      { type: "separator" },
      ...(current === undefined
        ? []
        : ([
            { label: `This window: ${current}`, enabled: false },
            { label: `Reset ${current}`, click: () => void open(current, true) },
            { type: "separator" },
          ] satisfies ReadonlyArray<MenuItemConstructorOptions>)),
      ...areas.map(([area, names]): MenuItemConstructorOptions => ({
        label: area,
        submenu: names.map((name) => ({
          label: name,
          toolTip: scenarios[name]?.about ?? "",
          click: () => void open(name, false),
        })),
      })),
      { type: "separator" },
      {
        label: "Light or dark",
        submenu: LOOKS.map(([look, label]) => ({
          label,
          type: "radio",
          checked: nativeTheme.themeSource === look,
          click: () => {
            nativeTheme.themeSource = look;
          },
        })),
      },
    ],
  };
};

/**
 * Names the scenario of the app on `dataFolder` in `window`'s title, and
 * opens this menu on a right click on its top row: on Windows and Linux the
 * window has no menu bar (buttons.ts).  An install keeps the system's own
 * menu there.
 */
export const scenarioWindow = (window: BrowserWindow, dataFolder: string): void => {
  window.on("system-context-menu", (e) => {
    e.preventDefault();
    Menu.buildFromTemplate([scenariosMenu(dataFolder)]).popup({ window });
  });
  const current = scenarioOf(dataFolder);
  if (current === undefined) return;
  window.on("page-title-updated", (e, title) => {
    e.preventDefault();
    window.setTitle(`${title} · ${current}`);
  });
};

/**
 * Gives the app's window its Scenarios sidebar item: a second preload
 * (devPreload.cjs) that offers the contact sheet's address, which the main
 * process answers to the renderer's own page alone and starts the sheet's
 * server for on the first ask, so a scenario's window that never shows the
 * sheet never starts it.
 */
export const install = (): void => {
  session.defaultSession.registerPreloadScript({
    type: "frame",
    filePath: path.join(checkout, "packages", "shell", "src", "devPreload.cjs"),
  });
  ipcMain.handle("arroxy-dev:sheet", (event) => {
    const frame = event.senderFrame;
    // Node's `URL` gives a scheme it doesn't know the opaque origin "null".
    const from = frame === null ? null : URL.parse(frame.url);
    if (
      frame === null ||
      frame.parent !== null ||
      from === null ||
      `${from.protocol}//${from.host}` !== RENDERER_ORIGIN
    )
      throw new Error("Only Arroxy's own window may ask");
    return sheetServer();
  });
};

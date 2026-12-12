import * as path from "node:path";
import { expect, it, vi } from "vitest";
import { scenariosFolder } from "@arroxy/dev/app";
import { scenarios } from "@arroxy/dev/scenarios";

const handlers = new Map<string, (event: unknown) => unknown>();
const preloads: Array<unknown> = [];
// The windows the sheet opens, and the one server it starts: stand-ins that say what they were asked.
const sheet = vi.hoisted(() => ({
  loaded: [] as Array<string>,
  /** Settled once the window has been asked to load its first page. */
  opened: Promise.withResolvers<void>(),
  child: undefined as undefined | import("node:events").EventEmitter,
}));
vi.mock("node:child_process", async (original) => {
  const { EventEmitter } = await import("node:events");
  return {
    ...(await original<typeof import("node:child_process")>()),
    spawn: () => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() });
      sheet.child = child;
      return child;
    },
  };
});
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  mkdirSync: () => undefined,
  openSync: () => 3,
  closeSync: () => undefined,
}));
vi.mock("electron", () => ({
  BrowserWindow: class {
    webContents = { setWindowOpenHandler: () => {}, on: () => {} };
    on = () => {};
    once = () => {};
    isDestroyed = () => false;
    loadURL = (url: string) => {
      sheet.loaded.push(url);
      sheet.opened.resolve();
      return Promise.resolve();
    };
  },
  dialog: {},
  ipcMain: {
    handle: (channel: string, f: (event: unknown) => unknown) => handlers.set(channel, f),
  },
  nativeTheme: { themeSource: "system" },
  session: { defaultSession: { registerPreloadScript: (p: unknown) => preloads.push(p) } },
}));

const { install, quitsOnClose, scenariosMenu, sheetEndedPage } = await import("../src/devMenu.ts");

type Item = { label?: string; enabled?: boolean; type?: string; submenu?: ReadonlyArray<Item> };
const items = (dataFolder: string) =>
  (scenariosMenu(dataFolder).submenu as ReadonlyArray<Item>).filter((i) => i.type !== "separator");
const AREAS = [
  "Downloads",
  "Done",
  "Questions",
  "Lists",
  "Tools",
  "Updates",
  "First start",
  "Feedback and usage reports",
];
const listed = (menu: ReadonlyArray<Item>) =>
  menu.filter((i) => AREAS.includes(i.label!)).flatMap((i) => i.submenu!.map((s) => s.label));

it("a checkout's Scenarios menu opens with Show all scenarios…, then lists every dev scenario once, under its area, then the light or dark the window follows, and names no scenario on another data folder", () => {
  const all = items(path.join(scenariosFolder, "..", "data"));
  expect(all.map((i) => i.label)).toEqual(["Show all scenarios…", ...AREAS, "Light or dark"]);
  expect(listed(all).toSorted()).toEqual(Object.keys(scenarios).toSorted());
  expect(all.find((i) => i.label === "Questions")!.submenu!.map((i) => i.label)).toContain(
    "item-question",
  );
  expect(all.at(-1)!.submenu!.map((i) => i.label)).toEqual(["As the system", "Light", "Dark"]);
  // A folder inside a scenario's, or one named like none, is no scenario's.
  for (const other of [
    path.join(scenariosFolder, "item-question", "data", "inner"),
    path.join(scenariosFolder, "nothing-like-it", "data"),
  ])
    expect(items(other).map((i) => i.label)).toEqual([
      "Show all scenarios…",
      ...AREAS,
      "Light or dark",
    ]);
});

it("on a scenario's data folder, the menu names that scenario after Show all scenarios… and offers its Reset", () => {
  const on = items(path.join(scenariosFolder, "item-question", "data"));
  expect(on.slice(0, 3).map((i) => [i.label, i.enabled])).toEqual([
    ["Show all scenarios…", undefined],
    ["This window: item-question", false],
    ["Reset item-question", undefined],
  ]);
  expect(on.slice(3).map((i) => i.label)).toEqual([...AREAS, "Light or dark"]);
});

it("the dev app's window gets the sheet's address from a second preload, which answers only the renderer's own top frame", () => {
  install();
  expect(preloads).toEqual([
    {
      type: "frame",
      filePath: expect.stringMatching(/packages[\\/]shell[\\/]src[\\/]devPreload\.cjs$/),
    },
  ]);
  const ask = handlers.get("arroxy-dev:sheet")!;
  const from = (url: string, parent: object | null = null) => ({ senderFrame: { url, parent } });
  // The sheet's own page and a page of the web, which the window shows in a
  // frame or never asks from, and an event with no frame.
  for (const event of [
    from("http://127.0.0.1:5173/sheet"),
    from("https://example.com/"),
    from("arroxy-app://renderer/", {}),
    from("arroxy-app://elsewhere/"),
    { senderFrame: null },
  ])
    expect(() => ask(event)).toThrow("Only Arroxy's own window may ask");
});

it("closing the window ends the app of a scenario's data folder and no other", () => {
  expect(quitsOnClose(path.join(scenariosFolder, "item-question", "data"))).toBe(true);
  for (const other of [
    path.join(scenariosFolder, "nothing-like-it", "data"),
    path.join(scenariosFolder, "item-question", "data", "inner"),
    path.join(scenariosFolder, "..", "data"),
  ])
    expect(quitsOnClose(other)).toBe(false);
});

it("the sheet's window, once its server has ended, says so with how it ended and where its log is, escaped", () => {
  const page = decodeURIComponent(
    sheetEndedPage("/work/.dev/scenarios/sheet.log<x>", 1).replace(
      /^data:text\/html;charset=utf-8,/,
      "",
    ),
  );
  expect(page).toContain("server ended");
  expect(page).toContain("ended with exit code 1");
  expect(page).toContain("/work/.dev/scenarios/sheet.log&#60;x&#62;");
  expect(page).not.toContain("<x>");
});

it("the sheet's window loads the ended page when its server exits, naming the signal that ended it", async () => {
  const submenu = scenariosMenu(path.join(scenariosFolder, "..", "data"))
    .submenu as unknown as Array<Item & { click: () => unknown }>;
  void submenu[0]!.click();
  expect(sheet.child).toBeDefined();
  (sheet.child as unknown as { stdout: import("node:events").EventEmitter }).stdout.emit(
    "data",
    Buffer.from("Every scenario: http://127.0.0.1:5999/\n"),
  );
  await sheet.opened.promise;
  expect(sheet.loaded).toEqual(["http://127.0.0.1:5999/"]);
  sheet.child!.emit("exit", null, "SIGKILL");
  const ended = decodeURIComponent(sheet.loaded[1]!.replace(/^data:text\/html;charset=utf-8,/, ""));
  expect(ended).toContain("server ended");
  expect(ended).toContain("SIGKILL");
  expect(ended).not.toContain("null");
});

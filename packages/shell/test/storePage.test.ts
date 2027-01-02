// The store's page opened in the browser the person pressed, on computers made
// up of the programs each system has; what a real one starts is tried by hand.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { type PageHost, storePage } from "../src/storePage.ts";

const listings = {
  firefox: { page: "https://fx.example", id: "a@b.c" },
  chrome: { page: "https://cr.example", id: "abc" },
  edge: { page: "https://cr.example", id: "abc" },
};

// A computer that has the programs in `has` and these registry keys, where each
// program starts unless `broken`, recording what was started and what went to
// the default browser.
const computer = (
  platform: NodeJS.Platform,
  has: ReadonlyArray<string>,
  more: Partial<PageHost> & { readonly keys?: Record<string, string>; broken?: true } = {},
) => {
  const opened: Array<string> = [];
  const { keys = {}, broken, ...given } = more;
  return {
    opened,
    verbs: storePage({
      platform,
      env: {},
      home: "/h",
      sandboxed: false,
      exists: (at) => has.includes(at),
      registry: async (key) => keys[key] && `    (Default)    REG_SZ    ${keys[key]}`,
      start: async ({ file, args }) => {
        if (!broken) opened.push([file, ...args].join(" "));
        return !broken;
      },
      openDefault: async (url) => void opened.push(`default ${url}`),
      listings,
      ...given,
    }),
  };
};
const appPath = (root: string, exe: string) =>
  `${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}`;
const chrome = "C:\\P\\Google\\Chrome\\Application\\chrome.exe";

it.each([
  [
    "macOS, by its app",
    "chrome",
    () => computer("darwin", ["/h/Applications/Google Chrome.app"]),
    "/usr/bin/open -a /h/Applications/Google Chrome.app https://cr.example",
  ],
  [
    "Windows, by the program it registered",
    "chrome",
    () => computer("win32", [chrome], { keys: { [appPath("HKLM", "chrome.exe")]: `"${chrome}"` } }),
    `${chrome} https://cr.example`,
  ],
  [
    "Edge, at the page its entry has",
    "edge",
    () => computer("darwin", ["/Applications/Microsoft Edge.app"]),
    "/usr/bin/open -a /Applications/Microsoft Edge.app https://cr.example",
  ],
])("the store's page opens in the browser pressed: %s", async (_, browser, on, started) => {
  const { verbs, opened } = on();
  expect(await verbs.opensItself(browser)).toBe(true);
  expect(await verbs.open(browser)).toBe("browser");
  expect(opened).toEqual([started]);
});

it("where the app can't open the browser pressed, or it doesn't start, the page opens in the default one, and the app says which", async () => {
  // Chromium and Chrome register one key: Chrome's program is no Chromium.
  const keys = { [appPath("HKLM", "chrome.exe")]: chrome };
  // A Linux PATH with a browser on it.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "arx-bin-"));
  onTestFinished(() => fs.rmSync(bin, { recursive: true }));
  fs.writeFileSync(path.join(bin, "google-chrome"), "", { mode: 0o755 });
  const linux = (more: { readonly sandboxed?: boolean; readonly broken?: true }) =>
    computer("linux", [], { env: { PATH: bin }, ...more });
  for (const [browser, of, itself] of [
    ["chromium", computer("win32", [chrome], { keys }), false],
    ["chrome", computer("win32", [chrome], { keys, sandboxed: true }), false],
    ["chrome", linux({ sandboxed: true }), false],
    // No folder of Windows can stand for one on a Linux PATH: its drive's ":" parts it.
    ...(process.platform === "win32" ? [] : [["chrome", linux({ broken: true }), true] as const]),
    ["chrome", computer("win32", [chrome], { keys, broken: true }), true],
    // A key that names another program, as any program may write it.
    [
      "edge",
      computer("win32", ["C:\\P\\other.exe"], {
        keys: { [appPath("HKCU", "msedge.exe")]: "C:\\P\\other.exe" },
        listings: { edge: listings.chrome },
      }),
      false,
    ],
  ] as const) {
    expect(await of.verbs.opensItself(browser)).toBe(itself);
    expect(await of.verbs.open(browser)).toBe("default");
    expect(of.opened).toEqual(["default https://cr.example"]);
  }
});

it("the window can name only a browser a store has the extension for, never an address or a program", async () => {
  const { verbs, opened } = computer("darwin", ["/Applications/Opera.app"]);
  for (const named of ["https://evil.example", "/bin/sh", "toString", "opera", undefined])
    await expect(verbs.open(named)).rejects.toThrow("No store has the extension");
  expect(opened).toEqual([]);
});

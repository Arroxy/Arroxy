// The page a browser adds Arroxy's extension from, opened in that very browser
// where the system lets one app pick another: an extension goes into the
// browser that shows its store's page, and the person pressed the button that
// names theirs.  Where it can't, the page opens in the default browser, and the
// window says so before the press.
//
// - macOS: the browser's app in an Applications folder, through `open -a`.
// - Windows: the program it registered under App Paths, as Start and Run find
//   it, or as a browser (`Clients\StartMenuInternet`) where it is under none, as
//   LibreWolf, each only where the file has the browser's own name; or the
//   Microsoft Store's alias for Firefox.
// - Linux: its command on the PATH, or `/snap/bin`'s for a Snap.  From inside
//   Arroxy's own Flatpak or Snap no program outside can be started.
//
// The window names a browser alone.  The address is the table's own
// (@arroxy/os/browsers), so no page can have the app open an address of its own.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type Browser, storeListings, type StoreListings, storeOf } from "@arroxy/os/browsers";
import { thisInstall } from "@arroxy/os/installKind";
import { readRegistry, registryValue } from "@arroxy/os/registry";
import { type Launch, onPath, startProgram } from "./programs.ts";

// How each browser is found.  `mac`: its app's names.  `windows`: its key under
// App Paths, and for two that share one, the folder that tells them apart;
// `client`, its key among the system's browsers, for one App Paths doesn't have.
// `linux`: its commands.
const programs: {
  readonly [B in Browser]: {
    readonly mac: ReadonlyArray<string>;
    readonly windows: readonly [exe: string, folder?: string];
    readonly client?: string;
    readonly linux: ReadonlyArray<string>;
  };
} = {
  firefox: { mac: ["Firefox"], windows: ["firefox.exe"], linux: ["firefox"] },
  librewolf: {
    mac: ["LibreWolf"],
    windows: ["librewolf.exe"],
    client: "LibreWolf",
    linux: ["librewolf"],
  },
  waterfox: { mac: ["Waterfox"], windows: ["waterfox.exe"], linux: ["waterfox"] },
  floorp: { mac: ["Floorp"], windows: ["floorp.exe"], linux: ["floorp"] },
  zen: { mac: ["Zen", "Zen Browser"], windows: ["zen.exe"], linux: ["zen-browser", "zen"] },
  chrome: {
    mac: ["Google Chrome"],
    windows: ["chrome.exe", "\\Google\\Chrome\\"],
    linux: ["google-chrome", "google-chrome-stable"],
  },
  chromium: {
    mac: ["Chromium"],
    windows: ["chrome.exe", "\\Chromium\\"],
    linux: ["chromium", "chromium-browser"],
  },
  edge: {
    mac: ["Microsoft Edge"],
    windows: ["msedge.exe"],
    linux: ["microsoft-edge", "microsoft-edge-stable"],
  },
  brave: {
    mac: ["Brave Browser"],
    windows: ["brave.exe"],
    linux: ["brave-browser", "brave"],
  },
  vivaldi: { mac: ["Vivaldi"], windows: ["vivaldi.exe"], linux: ["vivaldi", "vivaldi-stable"] },
  opera: { mac: ["Opera"], windows: ["opera.exe"], linux: ["opera"] },
};
const isBrowser = (b: unknown): b is Browser => typeof b === "string" && Object.hasOwn(programs, b);

/** What opening a store's page needs from the computer, faked in a test. */
export interface PageHost {
  readonly platform: NodeJS.Platform;
  readonly env: { readonly [k: string]: string | undefined };
  readonly home: string;
  /** Whether Arroxy runs in a sandbox of its own. */
  readonly sandboxed: boolean;
  /** Whether there is a file or folder, followed or not, at `at`. */
  readonly exists: (at: string) => boolean;
  /** A registry key's lines, as `readRegistry` gives them. */
  readonly registry: (key: string) => Promise<string | undefined>;
  readonly start: (l: Launch) => Promise<boolean>;
  /** Opens an address in the default browser. */
  readonly openDefault: (url: string) => Promise<void>;
  readonly listings: StoreListings;
}

const APP_PATHS = "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths";
const BROWSERS = "Software\\Clients\\StartMenuInternet";

// What starts `browser`, as it came in `sandbox`, at an address to add to its
// words; none where the app can't tell or the system won't have it.
const programOf = async (
  h: PageHost,
  browser: Browser,
  sandbox: unknown,
): Promise<Launch | undefined> => {
  const { mac, windows, client, linux } = programs[browser];
  if (h.sandboxed) return undefined;
  if (h.platform === "darwin") {
    const at = ["/Applications", path.posix.join(h.home, "Applications")]
      .flatMap((folder) => mac.map((name) => path.posix.join(folder, `${name}.app`)))
      .find(h.exists);
    return at === undefined ? undefined : { file: "/usr/bin/open", args: ["-a", at], waits: true };
  }
  if (h.platform === "win32") {
    const [exe, folder = ""] = windows;
    const keys = [
      `${APP_PATHS}\\${exe}`,
      ...(client === undefined ? [] : [`${BROWSERS}\\${client}\\shell\\open\\command`]),
    ];
    for (const key of keys.flatMap((k) => [`HKCU\\${k}`, `HKLM\\${k}`])) {
      const lines = await h.registry(key);
      const file = lines && registryValue(lines, "(Default)")?.replace(/^"|"$/g, "");
      // A key there may name any program.
      const isIts =
        file !== undefined &&
        path.win32.isAbsolute(file) &&
        path.win32.basename(file).toLowerCase() === exe;
      if (isIts && file.includes(folder) && h.exists(file)) return { file, args: [] };
    }
    const local = h.env["LOCALAPPDATA"];
    const alias = local && path.win32.join(local, "Microsoft\\WindowsApps\\firefox.exe");
    return browser === "firefox" && alias && h.exists(alias)
      ? { file: alias, args: [] }
      : undefined;
  }
  // A command of Snap's folder is the Snap, which a row of its own names.
  const folders =
    sandbox === "snap"
      ? "/snap/bin"
      : (h.env["PATH"] ?? "")
          .split(":")
          .filter((f) => path.posix.normalize(`${f}/`) !== "/snap/bin/")
          .join(":");
  for (const name of linux) {
    const file = onPath(name, { PATH: folders });
    if (file !== undefined) return { file, args: [] };
  }
  return undefined;
};

/** The two verbs of `ShellBridge`'s `storePage`, on the computer `h`. */
export const storePage = (h: PageHost) => ({
  opensItself: async (browser: unknown, sandbox?: unknown): Promise<boolean> =>
    isBrowser(browser) && (await programOf(h, browser, sandbox)) !== undefined,
  open: async (browser: unknown, sandbox?: unknown): Promise<"browser" | "default"> => {
    const store = isBrowser(browser) ? storeOf(browser) : undefined;
    const page = store && h.listings[store]?.page;
    if (!isBrowser(browser) || page === undefined)
      throw new Error(`No store has the extension for ${String(browser)}`);
    const program = await programOf(h, browser, sandbox);
    if (program && (await h.start({ ...program, args: [...program.args, page] }))) return "browser";
    await h.openDefault(page);
    return "default";
  },
});

/** This computer, for `storePage`. */
export const pageHost = (openDefault: PageHost["openDefault"]): PageHost => ({
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  sandboxed: ["flatpak", "snap"].includes(thisInstall().kind),
  exists: (at) => {
    try {
      // Not followed: nothing can look into the Microsoft Store's alias.
      return fs.lstatSync(at, { throwIfNoEntry: false }) !== undefined;
    } catch {
      return false;
    }
  },
  registry: readRegistry,
  start: startProgram,
  openDefault,
  listings: storeListings,
});

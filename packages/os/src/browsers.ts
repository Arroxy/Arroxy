// Where each browser looks for the programs its extensions may talk to
// (native messaging hosts), and where none can be reached: the one table the
// app writes its files by (packages/shell/src/browsers.ts), and its page and
// help say what works by.
//
// Read from the browsers' own code where it is open: Firefox's
// NativeManifests.sys.mjs and nsXREDirProvider.cpp, Floorp's, Waterfox's and
// Zen's changes to them, Chromium's chrome_paths.cc and launch_context_win.cc,
// and Brave's brave_main_delegate.cc.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { type Flatpak, writeShare } from "./flatpak.ts";

/** A browser of the table; the contract's `ExtensionBrowser` names each for a person. */
export type Browser =
  | "firefox"
  | "librewolf"
  | "waterfox"
  | "floorp"
  | "zen"
  | "chrome"
  | "chromium"
  | "edge"
  | "brave"
  | "vivaldi"
  | "opera";

/**
 * The two shapes of a host's file: Chrome's family names the extensions it lets
 * in as `allowed_origins`, Firefox's as `allowed_extensions`.
 */
export type HostFormat = "chrome" | "firefox";
export const formatOf = (b: Browser): HostFormat =>
  b === "firefox" || b === "librewolf" || b === "waterfox" || b === "floorp" || b === "zen"
    ? "firefox"
    : "chrome";

/** One way a browser is installed on macOS or Linux. */
export interface BrowserPlace {
  readonly browser: Browser;
  /** The folder that is there once this browser has run. */
  readonly seen: string;
  /**
   * The folder it reads hosts' files from; none where it runs in a sandbox
   * that lets its extensions reach no program outside.
   */
  readonly hosts?: string;
  /** The sandbox it came in. */
  readonly sandbox?: Sandbox;
}
export type Sandbox = "flatpak" | "snap";

/** What `browserPlaces` reads; `flatpak`: whether Arroxy itself runs in one. */
export interface PlaceFacts {
  readonly platform: NodeJS.Platform;
  readonly env: { readonly [name: string]: string | undefined };
  readonly home: string;
  readonly flatpak: boolean;
}

// Browsers as Flatpaks, by their ids, and as Snaps, by their names.
const flatpaks: ReadonlyArray<readonly [Browser, string]> = [
  ["firefox", "org.mozilla.firefox"],
  ["librewolf", "io.gitlab.librewolf-community"],
  ["waterfox", "net.waterfox.waterfox"],
  ["floorp", "one.ablaze.floorp"],
  ["zen", "app.zen_browser.zen"],
  ["chrome", "com.google.Chrome"],
  ["chromium", "org.chromium.Chromium"],
  ["edge", "com.microsoft.Edge"],
  ["brave", "com.brave.Browser"],
  ["vivaldi", "com.vivaldi.Vivaldi"],
  ["opera", "com.opera.Opera"],
];
const snaps: ReadonlyArray<readonly [Browser, string]> = [
  ["chromium", "chromium"],
  ["brave", "brave"],
  ["opera", "opera"],
];

/**
 * Every place a browser may be at on macOS or Linux; none on Windows, whose
 * browsers read the registry (`registryKeys`).
 *
 * On Linux every Firefox reads hosts from `~/.mozilla`, where its profiles were
 * until version 147.  One whose profiles are in `~/.config/mozilla` has no such
 * folder, so there it is to be made: with only hosts in it, Firefox keeps to
 * the profiles it has (tried with 162 and 164).  Reading hosts from
 * `~/.config/mozilla` too comes only with 164.
 */
export const browserPlaces = (f: PlaceFacts): ReadonlyArray<BrowserPlace> => {
  const p = path.posix;
  if (f.platform === "darwin") {
    const at = (...folder: ReadonlyArray<string>) =>
      p.join(f.home, "Library", "Application Support", ...folder);
    const own = (browser: Browser, ...folder: ReadonlyArray<string>): BrowserPlace => ({
      browser,
      seen: at(...folder),
      hosts: at(...folder, "NativeMessagingHosts"),
    });
    const mozilla = at("Mozilla", "NativeMessagingHosts");
    return [
      { browser: "firefox", seen: at("Firefox"), hosts: mozilla },
      own("librewolf", "librewolf"),
      own("waterfox", "Waterfox"),
      { browser: "floorp", seen: at("Floorp"), hosts: mozilla },
      { browser: "zen", seen: at("zen"), hosts: mozilla },
      own("chrome", "Google", "Chrome"),
      own("chromium", "Chromium"),
      own("edge", "Microsoft Edge"),
      // These two read Chrome's folder, and nothing in their own (tried with
      // Brave 1.96 and Opera 136 on macOS).
      ...(
        [
          ["brave", at("BraveSoftware", "Brave-Browser")],
          ["opera", at("com.operasoftware.Opera")],
        ] as const
      ).map(([browser, seen]): BrowserPlace => ({
        browser,
        seen,
        hosts: at("Google", "Chrome", "NativeMessagingHosts"),
      })),
      own("vivaldi", "Vivaldi"),
    ];
  }
  if (f.platform !== "linux") return [];
  const home = (...folder: ReadonlyArray<string>) => p.join(f.home, ...folder);
  // A Flatpak has a config folder of its own, and is told the person's.
  const named = f.env[f.flatpak ? "HOST_XDG_CONFIG_HOME" : "XDG_CONFIG_HOME"];
  const base = named !== undefined && p.isAbsolute(named) ? named : home(".config");
  const config = (...folder: ReadonlyArray<string>) => p.join(base, ...folder);
  const inside = (folder: string) => p.join(folder, "native-messaging-hosts");
  const own = (browser: Browser, folder: string): BrowserPlace => ({
    browser,
    seen: folder,
    hosts: p.join(folder, "NativeMessagingHosts"),
  });
  const readsMozillas = (browser: Browser, ...seen: ReadonlyArray<string>) =>
    seen.map((s): BrowserPlace => ({ browser, seen: s, hosts: inside(home(".mozilla")) }));
  const every: ReadonlyArray<BrowserPlace> = [
    // Ubuntu's Firefox is a Snap, which asks the desktop's portal to start a
    // host; the portal reads the person's own folder, where the Snap keeps
    // nothing, and asks the person first.
    ...readsMozillas("firefox", home(".mozilla"), config("mozilla")),
    ...readsMozillas("firefox", home("snap", "firefox")).map((b) => ({
      ...b,
      sandbox: "snap" as const,
    })),
    ...[home(".librewolf"), config("librewolf")].map((l): BrowserPlace => ({
      browser: "librewolf",
      seen: l,
      hosts: inside(l),
    })),
    { browser: "waterfox", seen: home(".waterfox"), hosts: inside(home(".waterfox")) },
    ...readsMozillas("floorp", home(".floorp"), config("floorp")),
    ...readsMozillas("zen", home(".zen"), config("zen")),
    own("chrome", config("google-chrome")),
    own("chromium", config("chromium")),
    own("edge", config("microsoft-edge")),
    own("brave", config("BraveSoftware", "Brave-Browser")),
    own("vivaldi", config("vivaldi")),
    // Chrome's folder, as on macOS, by what people report; its own in case.
    own("opera", config("opera")),
    { ...own("opera", config("google-chrome")), seen: config("opera") },
  ];
  // Arroxy's own sandbox shows it none of a browser's folder but the one for
  // hosts, where that is there already (packages/shell/package/flatpak.ts).
  const shown = f.flatpak
    ? every.flatMap((b) => (b.hosts === undefined ? [] : [{ ...b, seen: b.hosts }]))
    : every;
  return [
    ...shown,
    ...flatpaks.map(([browser, id]) => ({
      browser,
      seen: home(".var", "app", id),
      sandbox: "flatpak" as const,
    })),
    ...snaps.map(([browser, name]) => ({
      browser,
      seen: home("snap", name),
      sandbox: "snap" as const,
    })),
  ];
};

/**
 * The keys under the user's own root whose value names a host's file, on
 * Windows.  Chrome's is read by every browser of its family, after one of
 * its own where it has one.
 */
export const registryKeys: ReadonlyArray<{ readonly format: HostFormat; readonly key: string }> = [
  { format: "chrome", key: "Software\\Google\\Chrome\\NativeMessagingHosts" },
  { format: "firefox", key: "Software\\Mozilla\\NativeMessagingHosts" },
  { format: "firefox", key: "Software\\LibreWolf\\NativeMessagingHosts" },
];

// The folders each browser makes as it first runs on Windows, under the
// person's two; Firefox's second is the Microsoft Store's.
const onWindows = (env: PlaceFacts["env"]): ReadonlyArray<BrowserPlace> => {
  const under = (root: string | undefined, folders: ReadonlyArray<readonly [Browser, string]>) =>
    root === undefined
      ? []
      : folders.map(([browser, f]) => ({ browser, seen: path.win32.join(root, f) }));
  return [
    ...under(env["APPDATA"], [
      ["firefox", "Mozilla\\Firefox"],
      ["librewolf", "librewolf"],
      ["waterfox", "Waterfox"],
      ["floorp", "Floorp"],
      ["zen", "zen"],
      ["opera", "Opera Software\\Opera Stable"],
    ]),
    ...under(env["LOCALAPPDATA"], [
      ["firefox", "Packages\\Mozilla.Firefox_n80bbvh6b1yt2"],
      ["chrome", "Google\\Chrome\\User Data"],
      ["chromium", "Chromium\\User Data"],
      ["edge", "Microsoft\\Edge\\User Data"],
      ["brave", "BraveSoftware\\Brave-Browser\\User Data"],
      ["vivaldi", "Vivaldi\\User Data"],
    ]),
  ];
};

/**
 * Whether an extension in a browser can reach Arroxy, by how the two were
 * installed: `asks`, once the person says yes to a question of the system's
 * own; `sandboxed`, never, since the browser's sandbox lets extensions reach no
 * program; `unshared`, once the person shares its folder with Arroxy's Flatpak;
 * `coming`, not yet, as no store serves it (`storeOf`).
 */
export type Reach = "yes" | "asks" | "sandboxed" | "unshared" | "coming";

/** A browser of the table on this computer, one for each way it is installed. */
export interface BrowserHere {
  readonly browser: Browser;
  readonly reach: Reach;
  readonly sandbox?: Sandbox;
  /** Arroxy can't tell whether it is here. */
  readonly unsure?: true;
  /** What to share where it is `unshared`: for Flatseal's Other files, and the command that does the same. */
  readonly share?: { readonly files: ReadonlyArray<string>; readonly command: string };
}

/**
 * The browsers that have run on this computer, in the table's order.
 * `names`: what a folder holds; undefined where there is none.
 *
 * It says what a folder shows and no more: a browser that never ran isn't here,
 * and one removed without its profiles still is.  A folder with only hosts in
 * it is no sign of a browser: Arroxy makes Chrome's for Brave, and other
 * programs do the same.
 */
export const browsersHere = async (
  f: Omit<PlaceFacts, "flatpak">,
  names: (folder: string) => Promise<ReadonlyArray<string> | undefined>,
): Promise<ReadonlyArray<BrowserHere>> => {
  const places =
    f.platform === "win32" ? onWindows(f.env) : browserPlaces({ ...f, flatpak: false });
  const looked = await Promise.all(
    places.map(async (b): Promise<ReadonlyArray<BrowserHere>> => {
      const held = (await names(b.seen)) ?? [];
      const made = b.hosts === undefined ? undefined : path.posix.basename(b.hosts);
      if (!held.some((n) => n !== made && n !== ".DS_Store")) return [];
      const reach =
        b.sandbox !== undefined && b.hosts === undefined
          ? "sandboxed"
          : storeOf(b.browser) === undefined
            ? "coming"
            : b.sandbox === undefined
              ? "yes"
              : "asks";
      return [
        { browser: b.browser, reach, ...(b.sandbox === undefined ? {} : { sandbox: b.sandbox }) },
      ];
    }),
  );
  // Once each: a browser may have folders of two ages.
  return [
    ...new Map(looked.flat().map((b) => [`${b.browser} ${b.sandbox ?? ""}`, b] as const)).values(),
  ];
};

/**
 * The same in Arroxy's own Flatpak, which sees no browser: each that could
 * reach it, as `unsure`, and what to share for it first.
 *
 * The package shares none of these folders itself: whatever runs in Arroxy's
 * sandbox could write a file there that has the browser start a program outside
 * it, so only the person gives that away, one browser at a time.
 */
export const browsersOutside = (f: Flatpak): ReadonlyArray<BrowserHere> => {
  const folders = new Map<Browser, Set<string>>();
  for (const b of browserPlaces({
    platform: "linux",
    env: { HOST_XDG_CONFIG_HOME: f.configHome },
    home: f.home,
    flatpak: true,
  }))
    if (b.sandbox === undefined && b.hosts !== undefined)
      folders.set(b.browser, (folders.get(b.browser) ?? new Set()).add(b.hosts));
  return [...folders].flatMap(([browser, hosts]): ReadonlyArray<BrowserHere> => {
    if (storeOf(browser) === undefined) return [{ browser, reach: "coming", unsure: true }];
    const share = writeShare(f, [...hosts]);
    return share === undefined
      ? []
      : share === "none_needed"
        ? [{ browser, reach: "yes", unsure: true }]
        : [{ browser, reach: "unshared", unsure: true, share }];
  });
};

/** The stores the extension is in, each serving the browsers that add from it. */
export type Store = "firefox" | "chrome" | "edge";

/** The extension in a store: the page it is added from, and the id the store gave it. */
export interface StoreListing {
  readonly page: string;
  readonly id: string;
}
export type StoreListings = { readonly [S in Store]?: StoreListing };
const GOOGLES: StoreListing = {
  page: "https://chromewebstore.google.com/detail/adeianbpeobnjejghmoohjnnbpbdpoei",
  id: "adeianbpeobnjejghmoohjnnbpbdpoei",
};
/** The extension's id in Firefox's family, which the extension names itself: its build reads it here (packages/extension/build.ts). */
export const FIREFOX_ID = "extension@arroxy.com";
/**
 * The extension in each store: the one table of its addresses and ids, so that
 * none can be offered whose extension the app wouldn't let in
 * (packages/shell/src/browsers.ts).  Both go in as soon as the id is ours, which
 * may be before the store shows the page to anyone: it is offered only once the
 * tools manifest names the store too (`extensionStores`).  Google's and
 * Microsoft's stores find it by no search, so there these addresses are the
 * only way to it.
 *
 * Edge's entry is Google's page, which Edge takes an extension from too once the
 * person allows other stores (`asksForStore`); `edge` in the manifest turns it on.
 */
export const storeListings: StoreListings & {
  readonly firefox?: { readonly id: typeof FIREFOX_ID };
} = { chrome: GOOGLES, edge: GOOGLES };

/**
 * The store `browser` adds the extension from; none for Opera, which takes
 * Google's only with an add-on of its own first, and nobody has tried that.
 */
export const storeOf = (browser: Browser): Store | undefined =>
  formatOf(browser) === "firefox"
    ? "firefox"
    : browser === "opera"
      ? undefined
      : browser === "edge"
        ? "edge"
        : "chrome";

/** Whether `browser` first asks the person to allow extensions from where `listings` has its page, as Edge does for any store but its own. */
export const asksForStore = (browser: Browser, listings: StoreListings): boolean =>
  browser === "edge" && listings.edge !== undefined && listings.edge.page === listings.chrome?.page;

/** `browsersHere` of this process's own computer and person. */
export const browsersOfThisComputer = (): Promise<ReadonlyArray<BrowserHere>> =>
  browsersHere({ platform: process.platform, env: process.env, home: os.homedir() }, (folder) =>
    fs.promises.readdir(folder).catch(() => undefined),
  );

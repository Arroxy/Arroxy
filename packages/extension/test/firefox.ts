// A stock Firefox that runs the built extension without a window, driven by
// the same Playwright as the Chromium one (rig.ts), over WebDriver BiDi.
//
// Two things of Firefox's that a test meets:
// - **Its remote agent serves an extension's pages only to one that may reach
//   the browser itself,** and even then tells nothing of them by itself: each
//   has to be named in a command once (`wake`).  They never say they loaded,
//   so an address of ours is opened with `waitUntil: "commit"`.
// - **It looks for hosts in the person's home,** not in the profile, so this
//   one gets a home of its own (`hostsIn`).

import * as fs from "node:fs";
import * as path from "node:path";
import { type BrowserContext, firefox, type Frame, type Page } from "playwright";

export const FIREFOX_ID = "extension-test@arroxy.com";
/** The address its pages stand at, which Firefox else draws anew for each profile. */
const ADDRESS = "5a1f0c52-6d0e-4f0b-9d5a-2b7c1e90a3d4";
export const FIREFOX_PAGES = `moz-extension://${ADDRESS}/`;

/** Where this Firefox looks for hosts, in a home of the test's own. */
export const hostsIn = (home: string): string =>
  process.platform === "darwin"
    ? path.join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts")
    : path.join(home, ".mozilla", "native-messaging-hosts");

/**
 * A stock Firefox: Debian's, which CI installs beside its Chromium, or a Mac's
 * own.  Playwright's build takes no clicks in an extension's pages (157).
 */
const PROGRAM =
  process.platform === "darwin"
    ? "/Applications/Firefox.app/Contents/MacOS/firefox"
    : "/usr/bin/firefox-esr";

interface Session {
  readonly send: (method: string, params: object) => Promise<unknown>;
}
/**
 * What lies under what Playwright gave.  Its public interface neither installs
 * an extension in Firefox, nor names a frame in a command.
 */
const under = <T>(x: BrowserContext | Frame): T =>
  (
    x as unknown as { readonly _connection: { readonly toImpl: (x: unknown) => T } }
  )._connection.toImpl(x);

/** Firefox serves one of the extension's pages from its first command on. */
const wake = (f: Frame) => {
  if (!f.url().startsWith(FIREFOX_PAGES)) return;
  const { _id: context, _page: page } = under<{
    readonly _id: string;
    readonly _page: { readonly delegate: { readonly _session: Session } };
  }>(f);
  // A frame may be gone by then.
  page.delegate._session
    .send("script.evaluate", { expression: "0", target: { context }, awaitPromise: false })
    .catch(() => {});
};

/** Playwright's own answer to a signal tells the browser to quit, which may ask about it on the screen. */
export const unasked = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };

export const launchFirefox = (o: {
  readonly profile: string;
  readonly home: string;
  readonly width: number;
  readonly height: number;
  readonly dark: boolean;
  readonly downloads: boolean;
  /** It says yes by itself to what the extension asks to be allowed. */
  readonly allows: boolean;
}): Promise<BrowserContext> => {
  fs.mkdirSync(o.home, { recursive: true });
  return firefox.launchPersistentContext(o.profile, {
    // Playwright's word for a stock Firefox, over BiDi.
    channel: "moz-firefox",
    executablePath: PROGRAM,
    headless: true,
    acceptDownloads: o.downloads,
    ...unasked,
    viewport: { width: o.width, height: o.height },
    env: {
      ...process.env,
      MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1",
      HOME: o.home,
      // By this one macOS says where a person's folders are.
      CFFIXED_USER_HOME: o.home,
    },
    firefoxUserPrefs: {
      "extensions.webextensions.uuids": JSON.stringify({ [FIREFOX_ID]: ADDRESS }),
      "ui.systemUsesDarkTheme": o.dark ? 1 : 0,
      "extensions.webextOptionalPermissionPrompts": !o.allows,
    },
  });
};

interface Opened {
  readonly context: string;
  readonly parent?: string | null;
}
interface Behind {
  readonly _browser: {
    readonly _browserSession: Session & {
      readonly on: (event: string, heard: (e: Opened) => void) => void;
    };
    readonly _bidiPages: ReadonlyMap<string, unknown>;
    readonly _onBrowsingContextCreated: (tab: Opened) => void;
    readonly _bidiSessionInfo: { readonly capabilities: { readonly "moz:processID": number } };
  };
}
export const firefoxProcess = async (context: BrowserContext): Promise<number> =>
  under<Behind>(context)._browser._bidiSessionInfo.capabilities["moz:processID"];

/**
 * Firefox now and then never says that an extension opened a tab, and
 * Playwright then has no page for it, however long a test waits.  It still
 * says where that tab went: one it told nothing of before is asked after then,
 * and handed to Playwright as if it had been told of.
 */
const hearEveryTab = (context: BrowserContext) => {
  const browser = under<Behind>(context)._browser;
  const session = browser._browserSession;
  // Playwright hands this session only what no page of its own takes.
  session.on("browsingContext.navigationCommitted", ({ context: root }) => {
    session.send("browsingContext.getTree", { root, maxDepth: 0 }).then(
      (found) => {
        const [tab] = (found as { readonly contexts: readonly Opened[] }).contexts;
        if (tab && !tab.parent && !browser._bidiPages.has(root))
          browser._onBrowsingContextCreated(tab);
      },
      // A tab may be gone by then.
      () => {},
    );
  });
};

/** Installs the extension built in the folder `built`, as it lies there, and waits for its first page. */
export const installInFirefox = async (context: BrowserContext, built: string): Promise<void> => {
  const watch = (p: Page) => {
    p.on("framenavigated", wake);
    p.frames().forEach(wake);
  };
  context.pages().forEach(watch);
  context.on("page", watch);
  hearEveryTab(context);
  const first = context.waitForEvent("page");
  await under<Behind>(context)._browser._browserSession.send("webExtension.install", {
    extensionData: { type: "path", path: built },
  });
  // A tab is told of before it has its address.
  await (await first).waitForURL(/\?first$/, { waitUntil: "commit" });
};

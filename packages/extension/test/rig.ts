// The built extension in a Chromium or a Firefox (firefox.ts) without a
// window, on a profile of the test's own, with the real browser host, a real dev core and its fixture
// site.  The browser shows hand-written pages at the fixture site's
// addresses; nothing it asks for leaves this computer.
//
// **Nothing of it ever shows on the screen.**  A Chromium told to quit while it
// downloads asks about it in a window, without one of its own too.  So it is
// never told to: it is ended by its process, which this file started, however a
// test ends.  And on a Mac's own screen it downloads nothing itself
// (`BROWSER_DOWNLOADS`), since a run that is killed can't end it.

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { openScenario } from "@arroxy/dev/journey";
import type { Programs } from "@arroxy/dev/scenarios";
import { connect } from "@arroxy/client/node/connect";
import { Effect, Exit, Scope, Stream } from "effect";
import { type BrowserContext, chromium, type Page, type Worker } from "playwright";
import { windowShut } from "../../../scripts/app-window.ts";
import { withoutBanners } from "../../../scripts/mac-banners.ts";
import { buildExtension, type Store, TEST_ID } from "../build.ts";
import {
  FIREFOX_PAGES,
  firefoxProcess,
  installInFirefox,
  launchFirefox,
  unasked,
} from "./firefox.ts";
import { installHost } from "./host.ts";

/** A task as the app sees it, as far as a test looks. */
export interface Task {
  readonly ref: { readonly id: string };
  readonly name?: string;
  readonly input: { readonly url?: string };
  readonly state: {
    readonly _tag: string;
    readonly wait?: { readonly hold?: { readonly params?: { readonly account?: string } } };
  };
  readonly steps?: ReadonlyArray<{ readonly kind: string; readonly state: string }>;
}

export interface Rig {
  readonly context: BrowserContext;
  /** Lets the browser find Arroxy, where `missing` kept it from that. */
  readonly installHost: () => void;
  readonly core: Awaited<ReturnType<typeof openScenario>>;
  readonly folder: string;
  readonly profile: string;
  /** A page of the extension's own, in a tab. */
  readonly own: (address: string) => Promise<Page>;
  readonly background: () => Promise<Worker>;
  /** How many tasks the core has, as the app sees them. */
  readonly total: () => Promise<number>;
  /** The first `count` of the core's tasks that `is` holds for, as the app sees them, once there are so many. */
  readonly until: (count: number, is: (t: Task) => boolean) => Promise<ReadonlyArray<Task>>;
  /** Once the core's sign-in at a site, by the core's name for it, is as `state` says. */
  readonly signIn: (site: string, state: "signed_in" | "none") => Promise<void>;
  readonly close: () => Promise<void>;
}

/** Whether a test may have the browser download here; one that needs it is skipped where not. */
export const BROWSER_DOWNLOADS = !windowShut;

export interface RigOptions {
  /**
   * The browser may download files itself, where `BROWSER_DOWNLOADS`, and the
   * extension may see to them, as with `everywhere`.
   */
  readonly downloads?: boolean;
  /** The pages the browser meets, by their address. */
  readonly pages: { readonly [url: string]: string };
  /**
   * The extension may see every site once it asks, as no test can answer the
   * browser's own question: Firefox says yes by itself, and for Chromium the
   * package has it from the start.  Firefox takes back what a package has from
   * the start too, as the extension gives up what no choice needs yet.
   */
  readonly everywhere?: boolean;
  /**
   * What the browser downloads itself, by address (`downloads`): served over
   * a real connection by a server of the test's, at `port` on this computer.
   */
  readonly files?: { readonly urls: ReadonlyArray<string>; readonly port: number };
  /** Which store's package, and so which browser: Firefox for its own, Chromium for any other. */
  readonly store?: Store;
  readonly scenario?: string;
  readonly programs?: Programs;
  /** The browser finds no Arroxy at first. */
  readonly missing?: boolean;
  readonly dark?: boolean;
  readonly width?: number;
  readonly height?: number;
}

/**
 * Playwright's own Chromium where it is installed, the one of its two that runs
 * extensions without a window; else the system's, as the screens tests take
 * (packages/renderer/test/screens/window.ts), which on some CI machines is Chrome.
 */
export const chromiumProgram = () =>
  fs.existsSync(chromium.executablePath())
    ? { channel: "chromium" }
    : process.platform === "linux"
      ? { executablePath: "/usr/bin/chromium" }
      : { channel: "chrome" };
const launchChromium = async (o: {
  readonly profile: string;
  readonly width: number;
  readonly height: number;
  readonly dark: boolean;
  readonly downloads: boolean;
  /** Where on this computer every address leads (`RigOptions.files`). */
  readonly port: number | undefined;
}): Promise<BrowserContext> =>
  chromium.launchPersistentContext(o.profile, {
    ...chromiumProgram(),
    headless: true,
    acceptDownloads: o.downloads,
    ...unasked,
    viewport: { width: o.width, height: o.height },
    colorScheme: o.dark ? "dark" : "light",
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      "--enable-unsafe-extension-debugging",
      ...(o.port === undefined ? [] : [`--host-resolver-rules=MAP * 127.0.0.1:${o.port}`]),
      ...(process.platform === "linux" ? ["--disable-dev-shm-usage"] : []),
      ...(await withoutBanners(chromium)),
    ],
  });
/** Installs the extension built in the folder `built`: Chrome itself no longer takes one from its command line. */
const installInChromium = async (context: BrowserContext, built: string): Promise<void> => {
  const cdp = await context.browser()!.newBrowserCDPSession();
  // Newer than the protocol Playwright has types for.
  const send = cdp.send.bind(cdp) as unknown as (
    method: string,
    params: object,
  ) => Promise<unknown>;
  await send("Extensions.loadUnpacked", { path: built });
};
const chromiumProcess = async (context: BrowserContext): Promise<number> => {
  const cdp = await context.browser()!.newBrowserCDPSession();
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  return processInfo.find((p) => p.type === "browser")!.id;
};

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

// Ends the browser of `context` at once, by its process `id`, also where a signal
// ends this one first.  Answers what ends it, resolved once it is gone.
const endsByProcess = (context: BrowserContext, id: number): (() => Promise<void>) => {
  const kill = () => {
    try {
      process.kill(id, "SIGKILL");
    } catch {
      // Gone already.
    }
  };
  const onSignal = (signal: NodeJS.Signals) => {
    kill();
    forget();
    process.kill(process.pid, signal);
  };
  const forget = () => {
    process.off("exit", kill);
    for (const s of SIGNALS) process.off(s, onSignal);
  };
  process.on("exit", kill);
  for (const s of SIGNALS) process.on(s, onSignal);
  let gone = false;
  const closed = new Promise<void>((resolve) =>
    context.once("close", () => {
      gone = true;
      forget();
      resolve();
    }),
  );
  return () => {
    if (!gone) kill();
    return closed;
  };
};

export const openRig = async (o: RigOptions): Promise<Rig> => {
  if (o.downloads === true && !BROWSER_DOWNLOADS)
    throw new Error("A browser that downloads may ask about it on this Mac's screen");
  // Short: a socket's path has little room.
  const folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "arx-"));
  const [built, profile] = [path.join(folder, "ext"), path.join(folder, "profile")];
  const [store, home] = [o.store ?? "edge", path.join(folder, "home")];
  const inFirefox = store === "firefox";
  const size = { width: o.width ?? 1280, height: o.height ?? 800 };
  const ends: Array<() => Promise<unknown>> = [
    async () => {
      // The folders every home has, such as Library, macOS makes with a rule that
      // nobody may delete them, whichever a Firefox asks for before another
      // program made it; deleting one then fails as if it weren't empty.
      if (process.platform === "darwin") spawnSync("/bin/chmod", ["-RN", folder]);
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    },
  ];
  const close = async () => {
    for (const end of ends.toReversed()) await end();
  };
  try {
    const downloads = o.downloads === true;
    const everywhere = o.everywhere === true;
    await buildExtension(
      store,
      built,
      inFirefox ? { everywhere: false } : { everywhere, downloads },
    );
    const core = await openScenario(o.scenario ?? "fresh", path.join(folder, "core"), o.programs);
    ends.push(core.stop);
    const scope = Effect.runSync(Scope.make());
    ends.push(() => Effect.runPromise(Scope.close(scope, Exit.void)));
    const app = await Effect.runPromise(connect(core.data, "cli").pipe(Scope.provide(scope)));
    const install = () => installHost(inFirefox ? { home } : { profile }, folder, core.data);
    if (!o.missing) install();
    const how = { profile, ...size, dark: o.dark === true, downloads };
    const context = inFirefox
      ? await launchFirefox({ ...how, home, allows: everywhere || downloads })
      : await launchChromium({ ...how, port: o.files?.port });
    ends.push(
      endsByProcess(context, await (inFirefox ? firefoxProcess : chromiumProcess)(context)),
    );
    await (inFirefox ? installInFirefox : installInChromium)(context, built);
    await context.route(/^https?:/, (route) => {
      const url = route.request().url();
      if (o.files?.urls.includes(url)) return route.continue();
      const body = o.pages[url];
      return body === undefined
        ? route.fulfill({ status: 404, body: "" })
        : route.fulfill({ contentType: "text/html", body });
    });
    const every = { of: { _tag: "task", where: {} } };
    const all = app.call("find", every) as Effect.Effect<
      { readonly records: ReadonlyArray<Task>; readonly total: number },
      unknown
    >;
    /** What the core has, once `is` holds for it. */
    const until: Rig["until"] = (count, is) => {
      const has = new Map<string, Task>();
      const see = (t: Task | undefined) => {
        if (t !== undefined && is(t)) has.set(t.ref.id, t);
      };
      return Effect.runPromise(
        app.watch(every).pipe(
          // A new watch tells of no task that ended before it: `find` has those.
          Stream.tap((e) =>
            (e as { readonly _tag: string })._tag === "live"
              ? Effect.map(all, (r) => r.records.forEach(see))
              : Effect.sync(() => see((e as { readonly record?: Task }).record)),
          ),
          Stream.takeUntil(() => has.size >= count),
          Stream.runDrain,
          Effect.map(() => [...has.values()]),
        ),
      );
    };
    return {
      until,
      signIn: (site, state) =>
        Effect.runPromise(
          app.watch({ of: { _tag: "signin", site } }).pipe(
            Stream.takeUntil(
              (e) =>
                (e as { readonly record?: { readonly state?: string } }).record?.state === state,
            ),
            Stream.runDrain,
          ),
        ),
      total: () => Effect.runPromise(Effect.map(all, (r) => r.total)),
      context,
      installHost: install,
      core,
      folder,
      profile,
      own: async (address) => {
        const page = await context.newPage();
        if (inFirefox) await page.goto(FIREFOX_PAGES + address, { waitUntil: "commit" });
        else await page.goto(`chrome-extension://${TEST_ID}/${address}`);
        return page;
      },
      background: async () =>
        context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker")),
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
};

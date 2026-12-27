// Explore, the built-in browser where a user browses sites, signs in to
// them and finds things to download: one page in the window, over the area
// the renderer's Explore screen leaves for it, with no preload, in a
// session of its own kept in the data folder (`<data>/shell/Partitions/
// explore`).  It hands its whole cookie jar to Sign-ins and clears a site
// the core says was signed out (ARCHITECTURE.md, Sign-ins, "Explore hands
// over its whole jar"), lets the user see and clear its data
// (ARCHITECTURE.md, Sign-ins, "Explore's data is the user's"), goes out
// only on the core's route, blocks ads when asked (off as shipped) and
// offers the core's adds on a link, and hands the core each download a
// page starts.  While its page shows, the window's toasts show above it in
// a see-through layer of the shell's (toastLayer.ts), since the page, a
// native view, would hide the window's own; the page plays on beneath.  The
// renderer drives it through the preload's `explore` verbs and hears its
// state on `arroxy:explore-state` and its toasts' presses and closes on
// `arroxy:explore-toast`.

import * as fs from "node:fs";
import * as path from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  type MenuItemConstructorOptions,
  nativeTheme,
  systemPreferences,
  net,
  screen,
  session,
  type Session,
  WebContentsView,
  type WebContents,
} from "electron";
import { adsAndTrackingLists, ElectronBlocker } from "@ghostery/adblocker-electron";
import contextMenu from "electron-context-menu";
import { WriteReport } from "@arroxy/contract/calls";
import { read } from "@arroxy/contract/decode";
import { PlanAnswer } from "@arroxy/contract/plan";
import type { Read } from "@arroxy/contract/codec";
import { ProfileGroupRecord, ProfileRecord, SignInRecord } from "@arroxy/contract/records";
import { profileName } from "@arroxy/client/names";
import { inGroups } from "@arroxy/client/profiles";
import type {
  AccessAction,
  ExploreAsk,
  Bounds,
  ExplorePlace,
  ExploreProblem,
  ExploreState,
  ExploreToasts,
  ExploreVerb,
} from "@arroxy/client/explore";
import { zoomOf, zoomStep } from "@arroxy/client/explore";
import {
  cookiesToClear,
  cookiesToTake,
  type LinkEntry,
  linkMenu,
  linkOn,
  listedCookies,
  loadProblem,
  pageDownload,
  proxyOf,
  pushCall,
  pushedCookies,
  removals,
  removalsForHosts,
  settingsToTake,
  signedInHere,
  spaced,
  waitsForExplore,
  withoutPartitioned,
} from "./exploreRules.ts";
import { adBoxes } from "./adBoxes.ts";
import { popupPreferences, popupWindow } from "./explorePopup.ts";
import { pressesIn } from "./presses.ts";
import type { Look, Surroundings } from "./chromiumLook.ts";
import { oldExploreCookies, oldExploreSettings } from "@arroxy/os/oldExplore";
import { partitionedReader } from "./partitionedCookies.ts";
import { say, translate } from "./say.ts";
import { toastLayer } from "./toastLayer.ts";
import { tellRenderer } from "./window.ts";

/** The core while a session is open. */
export interface ExploreCore {
  readonly call: (method: string, payload: unknown) => Promise<unknown>;
}

const web = (url: string) => /^https?:\/\//i.test(url);
// A push waits 2 s after the first change and starts at least a minute
// after the last one, or at once for the first five minutes of a sign-in.
const settle = 2_000;
const gap = 60_000;
const signInGapless = 5 * 60_000;
// How long a clear of Explore's data waits for a copy of old Arroxy's
// sign-ins: past what a copy of thousands of cookies takes.
const turnFor = 30_000;
// The ad blocker's lists are fetched again a week after the last fetch,
// and a failed fetch is tried again five minutes on.
const listsFor = 7 * 24 * 3600_000;
const listsRetry = 5 * 60_000;
// The most downloads of one site that wait for the person's word at once.
const mostAsks = 10;
// A proxy no connection reaches: a route Explore can't take loads nothing
// rather than going out direct.
const nowhere = "http://0.0.0.0:0";

// The longest an answer from the core is waited for: a link menu waited
// for longer reads as broken; Quit never hangs on a core that doesn't answer.
const within = <A>(ms: number, p: Promise<A>) =>
  new Promise<A | undefined>((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms);
    p.then(
      (a) => (clearTimeout(t), resolve(a)),
      () => (clearTimeout(t), resolve(undefined)),
    );
  });

// What the shell keeps of Explore across starts, a convenience of this
// computer's app: where it was, its toolbar's settings, and the route last
// heard, so a page opened before the core answers never goes out direct.
interface Kept {
  readonly url?: string | undefined;
  readonly adBlock?: boolean;
  readonly pageZoom?: number;
  readonly route?: unknown;
  // The route record's `computer`, which the `system` route reads.
  readonly computer?: unknown;
  // The hosts a copy of old Arroxy's sign-ins leaves alone, while it runs.
  readonly spared?: ReadonlyArray<string> | undefined;
}

// A value kept in a file of its own across starts: `was`, as the last run left
// it, none where no file can be read, and `changed`, which keeps another.
const keptJson = (file: string) => {
  let writing = Promise.resolve();
  let latest = "";
  let written = "";
  // One write at a time, each through a file moved into place, so a crash
  // leaves the whole of one write or the whole of the one before.
  const write = () => {
    writing = writing
      .then(async () => {
        const text = latest;
        if (text === written) return;
        await fs.promises.writeFile(`${file}.tmp`, text);
        await fs.promises.rename(`${file}.tmp`, file);
        written = text;
      })
      .catch((e: unknown) => console.error("What Explore keeps:", e));
  };
  const read = (): unknown => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return undefined;
    }
  };
  return {
    was: read(),
    changed: (now: unknown) => {
      latest = JSON.stringify(now);
      write();
    },
    /** Whether the file holds the last value, tried once more where its write failed. */
    written: async (): Promise<boolean> => {
      write();
      await writing;
      return written === latest;
    },
  };
};

/**
 * Explore, made once the app is ready.  `window` is the renderer's window
 * once it exists; `folder` is the shell's own (`<data>/shell`); `add`
 * sends an action's `add` call and tells the user what was added.
 */
export const explore = (opts: {
  readonly window: () => BrowserWindow | undefined;
  readonly folder: string;
  readonly packaged: boolean;
  readonly add: (call: unknown) => Promise<void>;
  /** Whether a page plays a video a person watches. */
  readonly playing: (page: WebContents, plays: boolean) => void;
  /** Gives the session stock Chromium's look (`chromiumLook.ts`). */
  readonly look: (ses: Session, around: Surroundings) => Look;
}) => {
  const partition = "persist:explore";
  const ses = session.fromPartition(partition);
  // Made before anything uses the session's cookies, which Windows'
  // Chromium then holds locked.
  // Where a cookie database's copy lies while it is read, which a crash can
  // leave behind.
  const copies = path.join(opts.folder, "cookies-copy");
  fs.rmSync(copies, { recursive: true, force: true });
  const partitioned =
    ses.storagePath === null ? undefined : partitionedReader(ses.storagePath, copies);
  // The page area's size in CSS pixels and its pixel ratio, for the hints
  // that tell a site its window.
  const viewport = () => {
    if (placed === undefined) return undefined;
    const zoom = pageZoom / 100;
    return {
      width: Math.round((whole ?? placed.width) / zoom),
      height: Math.round(placed.height / zoom),
    };
  };
  // What each site asked for, which Chromium keeps until the site's data is
  // cleared.
  const hintsKept = keptJson(path.join(opts.folder, "client-hints.json"));
  // The names a device at home answered for (`localGuard.ts`).
  const ledKept = keptJson(path.join(opts.folder, "local-names.json"));
  const ratio = () =>
    placed === undefined
      ? screen.getPrimaryDisplay().scaleFactor
      : screen.getDisplayMatching(placed).scaleFactor * (pageZoom / 100);
  let probe: WebContentsView | undefined;
  const look = opts.look(ses, {
    viewport,
    dark: () => nativeTheme.shouldUseDarkColors,
    ratio,
    reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
    reducedTransparency: () => nativeTheme.prefersReducedTransparency,
    kept: hintsKept,
    led: ledKept,
    pages: () => [...pages],
    probe: () => {
      // Held while it works: a view nothing holds is collected, and its page
      // with it.
      const view = new WebContentsView({ webPreferences: { session: ses, sandbox: true } });
      probe = view;
      view.webContents.once("destroyed", () => {
        if (probe === view) probe = undefined;
      });
      return view.webContents;
    },
  });
  // Without the look a page still opens, as Electron shows it.
  const looking = look.ready.catch((e: unknown) => console.error("Explore's look:", e));
  // A page asks for nothing beyond showing itself: no camera, location,
  // notifications or devices.
  const allowed = new Set(["fullscreen", "clipboard-sanitized-write"]);
  ses.setPermissionRequestHandler((_wc, p, answer) => answer(allowed.has(p)));
  ses.setPermissionCheckHandler((_wc, p) => allowed.has(p));

  // A site that asks for a certificate of the computer's gets none, and the
  // page goes on without: a certificate names its owner.
  app.on("select-client-certificate", (e, _wc, _url, _list, answer) => {
    e.preventDefault();
    answer();
  });

  const keptFile = path.join(opts.folder, "explore.json");
  let kept: Kept = {};
  try {
    kept = JSON.parse(fs.readFileSync(keptFile, "utf8")) as Kept;
  } catch {
    // First start, or a file it can't read: the shipped values.
  }
  // One write at a time, the latest last, each through a file moved into
  // place, so a crash leaves one of them whole.  Answers when it is written.
  let writing: Promise<unknown> = Promise.resolve();
  const write = (k: Kept) => {
    kept = { ...kept, ...k };
    const text = JSON.stringify(kept);
    const written = writing.then(async () => {
      await fs.promises.writeFile(`${keptFile}.tmp`, text);
      await fs.promises.rename(`${keptFile}.tmp`, keptFile);
    });
    writing = written.catch(() => {});
    return written;
  };
  // A convenience that couldn't be kept is lost quietly.
  const keep = (k: Kept) => void write(k).catch(() => {});

  let core: ExploreCore | undefined;
  let view: WebContentsView | undefined;
  let attached: BrowserWindow | undefined;
  let placed: Bounds | undefined;
  // The address on its way that the person asked for, until its page opens or it ends in none.
  let asked: string | undefined;
  // How wide the page is laid out, where that is wider than `placed` (`ExplorePlace`).
  let whole: number | undefined;
  let signingIn:
    | {
        readonly site: string;
        readonly since: number;
        readonly action?: AccessAction;
        readonly task?: string;
      }
    | undefined;
  let adBlock = kept.adBlock === true;
  let pageZoom = zoomOf(kept.pageZoom ?? 100);
  let fullscreen = false;
  let proxyAuth: { readonly username?: string; readonly password?: string } = {};
  let routeProblem: ExploreProblem | undefined;
  let pageProblem: ExploreProblem | undefined;
  // What pages asked to download by themselves, the first shown, and what
  // adds it.
  let asks: ReadonlyArray<
    ExploreAsk & { readonly by: string; readonly url: string; readonly call: unknown }
  > = [];
  let lastAsk = 0;
  // Whether the ad lists stop requests now, or couldn't be fetched.
  let adsStopped = false;
  let adsFailed = false;
  const ads = (): ExploreState["adBlock"] =>
    !adBlock ? "off" : adsStopped ? "on" : adsFailed ? "failed" : "starting";

  const state = (): ExploreState => {
    const wc = view?.webContents;
    const problem =
      routeProblem ??
      pageProblem ??
      (ads() === "failed" ? ({ code: "ad_lists_failed" } as const) : undefined);
    return {
      url: asked ?? (wc?.getURL() || kept.url || ""),
      canBack: wc?.navigationHistory.canGoBack() ?? false,
      canForward: wc?.navigationHistory.canGoForward() ?? false,
      loading: wc?.isLoading() ?? false,
      adBlock: ads(),
      pageZoom,
      ...(signingIn === undefined
        ? {}
        : {
            signingIn: signingIn.site,
            signInAction: signingIn.action,
            signInTask: signingIn.task,
          }),
      ...(problem === undefined ? {} : { problem }),
      ...(asks[0] === undefined
        ? {}
        : { asks: { id: asks[0].id, site: asks[0].site, name: asks[0].name } }),
    };
  };
  const tell = () => tellRenderer(opts.window(), "arroxy:explore-state", state());
  const layer = toastLayer({
    window: opts.window,
    told: (e) => tellRenderer(opts.window(), "arroxy:explore-toast", e),
  });

  // ---- Its cookies, to Sign-ins.
  // Its jar as Electron lists it, less the cookies Chromium keeps for one
  // top-level site (read from its cookie database, which holds no cookie
  // that ends with the session; on Windows, mostly as read at start:
  // `partitionedReader`); where that can't be read the jar goes whole.
  const sharedJar = async () => {
    const jar = await ses.cookies.get({});
    try {
      await ses.cookies.flushStore();
      return partitioned === undefined ? jar : withoutPartitioned(jar, partitioned.read());
    } catch (e) {
      console.error("Explore's partitioned cookies:", e);
      return jar;
    }
  };
  const pushJar = async (c: ExploreCore) =>
    read(
      WriteReport,
      await c.call(
        "edit",
        pushCall(pushedCookies(await sharedJar(), Date.now()), ses.getUserAgent()),
      ),
    );
  const push = async () => {
    const c = core;
    if (c === undefined) return;
    const clear = cookiesToClear(await pushJar(c));
    if (clear.length === 0) return;
    for (const k of clear) await ses.cookies.remove(k.url, k.name);
    await ses.cookies.flushStore();
    await pushJar(c);
  };
  const pushes = spaced(() => push().catch((e: unknown) => console.error("Explore's push:", e)), {
    settle,
    gap: () => (signingIn !== undefined && Date.now() - signingIn.since < signInGapless ? 0 : gap),
    clock: Date.now,
    after: (ms, f) => {
      const t = setTimeout(f, ms);
      return () => clearTimeout(t);
    },
  });
  ses.cookies.on("changed", (_e, c) => {
    partitioned?.changed({ host: c.domain ?? "", name: c.name, path: c.path ?? "/" });
    pushes.change();
  });

  // ---- Ads: their requests are stopped, and the boxes they leave hidden by a
  // style sheet as each page opens (adBoxes.ts).  What only a script in the
  // page could do is left, such as a video's own ads.
  let blocker:
    | Promise<{ readonly stops: ElectronBlocker; readonly boxesOf: (url: string) => string }>
    | undefined;
  // The style sheet for a page's ad boxes, while ads stop, and the open page's own.
  let boxesOf: ((url: string) => string) | undefined;
  let boxes: { readonly wc: WebContents; readonly key: Promise<string | undefined> } | undefined;
  // The page just opened has none yet, and none that stood is left as ads are allowed again.
  const hideBoxes = (wc: WebContents, opened = false) => {
    const was = boxes?.wc === wc && !opened ? boxes.key : undefined;
    void was
      ?.then((key) => (key === undefined ? undefined : wc.removeInsertedCSS(key)))
      .catch(() => undefined);
    const css = boxesOf?.(wc.getURL()) ?? "";
    boxes =
      css === ""
        ? undefined
        : // Of the person's origin, so no rule of the site's shows a box again.
          { wc, key: wc.insertCSS(css, { cssOrigin: "user" }).catch(() => undefined) };
  };
  let failedAt = -Infinity;
  const listsFile = path.join(opts.folder, "adblock.bin");
  const cached = async (age: number) => {
    const at = await fs.promises.stat(listsFile).catch(() => undefined);
    if (at === undefined || Date.now() - at.mtimeMs > age) return undefined;
    return ElectronBlocker.deserialize(await fs.promises.readFile(listsFile));
  };
  // A list's request on Explore's session, answering a proxy that asks for
  // an account with the route's, as the page's own requests are answered:
  // `ses.fetch` reaches no `login` handler, so such a proxy refused it.
  const listFetch = (url: string) =>
    new Promise<Response>((resolve, reject) => {
      const req = net.request({ url, session: ses, useSessionCookies: false });
      req.on("login", (auth, answer) =>
        auth.isProxy && proxyAuth.username !== undefined
          ? answer(proxyAuth.username, proxyAuth.password ?? "")
          : answer(),
      );
      req.on("response", (res) => {
        const chunks: Array<Buffer> = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode })),
        );
        res.on("error", reject);
      });
      req.on("error", reject);
      req.end();
    });
  const lists = async () => {
    const fresh = await cached(listsFor).catch(() => undefined);
    // Lists kept before boxes were hidden hold no rule for them, and serve until they age.
    if (fresh !== undefined) return fresh;
    // Fetched only on the core's route, and a refusal, such as a proxy's
    // 407 or a portal's page, is never taken for a list.
    await routeReady;
    try {
      const b = await ElectronBlocker.fromLists(
        async (url: string) => {
          const r = await listFetch(url);
          if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
          const text = await r.text();
          if (text.trimStart().startsWith("<")) throw new Error(`${url}: a web page, no list`);
          return new Response(text);
        },
        adsAndTrackingLists,
        { loadCosmeticFilters: true, loadNetworkFilters: true },
      );
      // A page a network answers with in the lists' place reads as a few odd rules.
      if (b.getFilters().networkFilters.length < 1_000) throw new Error("no list of ads came");
      await fs.promises.writeFile(listsFile, b.serialize()).catch(() => {});
      return b;
    } catch (e) {
      // Older lists block most of what new ones would.
      const old = await cached(Infinity).catch(() => undefined);
      if (old !== undefined) return old;
      throw e;
    }
  };
  const useBoxes = (of: typeof boxesOf) => {
    if (of === boxesOf) return;
    boxesOf = of;
    const wc = view?.webContents;
    // One still to open gets its own as it does.
    if (wc !== undefined && framed && !wc.isDestroyed()) hideBoxes(wc);
  };
  // The look owns the session's request hooks, and runs the blocker's.
  const blockAds = async () => {
    if (!adBlock) {
      look.ads(undefined);
      adsStopped = false;
      useBoxes(undefined);
      return;
    }
    if (blocker === undefined && Date.now() - failedAt < listsRetry) return;
    blocker ??= lists().then((stops) => ({ stops, boxesOf: adBoxes(stops) }));
    const had = ads();
    try {
      const b = await blocker;
      adsFailed = false;
      if (adBlock) {
        look.ads(b.stops);
        adsStopped = true;
        useBoxes(b.boxesOf);
      }
    } catch (e) {
      console.error("Explore's ad lists:", e);
      blocker = undefined;
      failedAt = Date.now();
      adsFailed = true;
      setTimeout(() => void (adBlock && blockAds()), listsRetry + 1_000);
    }
    if (ads() !== had) tell();
  };
  if (adBlock) void blockAds();
  const setAdBlock = (on: boolean) => {
    // Turned on past the wait, the lists are asked for again at once.
    if (on && Date.now() - failedAt >= listsRetry) adsFailed = false;
    adBlock = on;
    keep({ adBlock });
    tell();
    return blockAds();
  };

  // ---- The route.
  // Known once the kept route or the core's is in place: no page and no
  // list fetch goes out before.
  let known: () => void = () => {};
  const routeReady = new Promise<void>((r) => (known = r));
  let applied: string | undefined;
  const takeRoute = async (route: unknown, computer?: unknown) => {
    const p = proxyOf(route, computer);
    const key = JSON.stringify(p);
    if (key === applied) return;
    const changing = applied !== undefined;
    applied = key;
    proxyAuth = p.mode === "fixed_servers" ? p : {};
    routeProblem = p.mode === "blocked" ? { code: p.reason, fix: "proxy_settings" } : undefined;
    await ses.setProxy(
      p.mode === "direct" || p.mode === "system"
        ? { mode: p.mode }
        : { mode: "fixed_servers", proxyRules: p.mode === "blocked" ? nowhere : p.proxyRules },
    );
    // Connections already open would keep the old route.
    if (changing) await ses.closeAllConnections();
    known();
    tell();
  };
  if ("route" in kept) void takeRoute(kept.route, kept.computer);

  // ---- The page.
  const zoomTo = (z: number) => {
    pageZoom = z;
    keep({ pageZoom: z });
    view?.webContents.setZoomFactor(z / 100);
    tell();
  };
  const step = (d: -1 | 1) => {
    const z = zoomStep(pageZoom, d);
    if (z !== pageZoom) zoomTo(z);
  };

  // ---- Downloads.
  // The images Save Image As asked for, until their download starts.
  const savingAs = new Set<string>();
  const imageItems = (wc: WebContents, image: string): Array<MenuItemConstructorOptions> => [
    {
      label: say("explore.saveImage"),
      click: () => {
        savingAs.add(image);
        wc.downloadURL(image);
      },
    },
    { label: say("explore.copyImageAddress"), click: () => clipboard.writeText(image) },
  ];
  // The sign-in just made reaches the core before the add.
  // One begun on the page beside the window's own controls is the window's to
  // send, whose Downloads then shows it; any other is told in a notification.
  // `window`: pressed in Explore's toolbar, whether or not its page shows now.
  const addAfterPush = (call: unknown, from: WebContents | "window" | undefined) =>
    void within(5_000, pushes.now()).then(() =>
      from === "window" ||
      (placed !== undefined && from !== undefined && from === view?.webContents)
        ? tellRenderer(opts.window(), "arroxy:explore-add", call)
        : opts.add(call),
    );
  ses.on("will-download", (e, item, from) => {
    const url = item.getURL();
    // The address asked for, before any redirect led to `url`.
    const asked = item.getURLChain()[0] ?? url;
    const d = pageDownload(url, savingAs.delete(asked), from?.getURL() ?? "");
    if (d._tag === "save") return;
    e.preventDefault();
    if (from !== undefined && pressed.get(from)?.takes(asked, item.hasUserGesture()))
      return addAfterPush(d.call, from);
    // Who asks: a window opened empty has the site of the page that opened it,
    // though not its address.  One no longer known counts as one site with others.
    const by =
      URL.parse(from?.getURL() ?? "")?.host || URL.parse(from?.mainFrame.origin ?? "")?.host || "";
    // A site that asks on and on for the same, or for ever more, adds nothing.
    if (asks.filter((a) => a.by === by).length >= mostAsks || asks.some((a) => a.url === url))
      return;
    const site = by || new URL(url).host;
    asks = [...asks, { id: ++lastAsk, by, site, name: item.getFilename(), url, call: d.call }];
    tell();
  });

  // The profiles and their groups as the core holds them, by key, for the
  // link menu; none before the first session.
  const profiles = new Map<
    string,
    Read<typeof ProfileRecord> & { readonly record: Record<string, unknown> }
  >();
  const profileGroups = new Map<string, Read<typeof ProfileGroupRecord>>();
  // Keeps the pointer in sight while a menu is open over `wc`'s page, between
  // the menu's `onShow` and `onClose`.  A player hides the pointer once the
  // mouse has been still a moment, and on macOS that reaches the open menu
  // too, which then has none until it closes.  Only a page that does so gets
  // the style, whose `user` origin wins over the page's own, in its shadow
  // roots too; one hidden before the menu opened, macOS shows by itself.
  // Not a frame in the page: Electron styles the page alone.
  const pointerOver = (wc: WebContents) => {
    let style: Promise<string> | undefined;
    const changed = (_e: Electron.Event, type: string) => {
      if (type !== "none" || style !== undefined) return;
      style = wc.insertCSS("* { cursor: default !important; }", { cssOrigin: "user" });
      // The page may be gone by now.
      void style.catch(() => {});
    };
    return {
      onShow: () => {
        if (process.platform !== "darwin") return;
        // Each submenu opening says so again; the closing comes once.
        wc.off("cursor-changed", changed);
        wc.on("cursor-changed", changed);
      },
      onClose: () => {
        wc.off("cursor-changed", changed);
        void style?.then((key) => wc.removeInsertedCSS(key)).catch(() => {});
        style = undefined;
      },
    };
  };
  // What the core says a link leads to, as its menu offers it.
  const linkMenuFor = async (wc: WebContents, url: string, image: string | undefined) => {
    const c = core;
    const answer =
      c === undefined
        ? undefined
        : await within(
            1_500,
            c.call("plan", { of: { _tag: "links", inputs: [linkOn(url, wc.getURL())] } }),
          );
    const planned = answer === undefined ? undefined : read(PlanAnswer, answer).planned[0];
    const itemOf = (e: LinkEntry): MenuItemConstructorOptions => {
      switch (e._tag) {
        case "separator":
          return { type: "separator" };
        case "cannot":
          return { label: e.label, enabled: false };
        case "copy":
          return { label: e.label, click: () => clipboard.writeText(url) };
        case "menu":
          return { label: e.label, submenu: e.of.map(itemOf) };
        case "profile":
          return {
            // A name of the person's own: `&` marks a mnemonic in a menu.
            label: e.label.replaceAll("&", "&&"),
            // Not `radio`: Electron makes each stretch between separators a
            // group of its own and marks the first of any with none marked.
            type: "checkbox",
            checked: e.current,
            click: () => addAfterPush(e.call, wc),
          };
        case "add":
          return { label: e.label, click: () => addAfterPush(e.call, wc) };
      }
    };
    const groups = inGroups([...profileGroups.values()], [...profiles.values()])
      .map((g) => g.profiles.filter((p) => p.state === "active"))
      .filter((g) => g.length > 0)
      .map((g) => g.map((p) => ({ key: p.ref.key, label: profileName(p.record, translate()) })));
    const items = linkMenu(planned?.input, { groups, current: planned?.profile?.key }).map(itemOf);
    if (image !== undefined && web(image))
      items.push({ type: "separator" }, ...imageItems(wc, image));
    const host = BrowserWindow.fromWebContents(wc) ?? opts.window();
    const menu = Menu.buildFromTemplate(items);
    const pointer = pointerOver(wc);
    menu.on("menu-will-show", pointer.onShow);
    menu.on("menu-will-close", pointer.onClose);
    menu.popup(host === undefined ? {} : { window: host });
  };

  // Explore's open pages: its own and each popup.
  const pages = new Set<WebContents>();
  // What was pressed in each.
  const pressed = new WeakMap<WebContents, ReturnType<typeof pressesIn>>();
  const loadIn = (wc: WebContents, url: string, by?: "person" | "page" | undefined) => {
    pressed.get(wc)?.loads(url, by);
    void wc.loadURL(url);
  };
  // What every page of Explore's, its own or a popup, may and may not do.
  const guard = (wc: WebContents) => {
    pages.add(wc);
    wc.once("destroyed", () => pages.delete(wc));
    // A video counts as watched while it can be heard, or while it fills the
    // screen, as with the sound off.  A silent one inside a page doesn't: an
    // advert plays for as long as the page is open.
    let heard = false;
    let runs = false;
    let fills = false;
    const watched = () => opts.playing(wc, heard || (runs && fills));
    const over = () => {
      heard = runs = fills = false;
      watched();
    };
    wc.on("audio-state-changed", (e) => ((heard = e.audible), watched()));
    wc.on("media-started-playing", () => ((runs = true), watched()));
    wc.on("media-paused", () => ((runs = false), watched()));
    wc.on("enter-html-full-screen", () => ((fills = true), watched()));
    wc.on("leave-html-full-screen", () => ((fills = false), watched()));
    wc.on("did-navigate", over);
    wc.on("render-process-gone", over);
    wc.once("destroyed", over);
    look.watch(wc);
    // WebRTC's UDP would go around the proxy and show the user's address.
    wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    wc.on("will-navigate", (e, url) => {
      if (!web(url)) e.preventDefault();
    });
    // A page never keeps the user on it by asking whether to leave.
    wc.on("will-prevent-unload", (e) => e.preventDefault());
    const presses = pressesIn(wc);
    pressed.set(wc, presses);
    wc.setWindowOpenHandler(({ url, disposition }) => {
      // A tab, a middle or Ctrl click's too, opens in the page it was asked
      // from, since Explore has no tabs; a popup, such as a site's "sign in
      // with" window, opens as one, so it can answer the page that opened it.
      // Some sites open it empty and send it to its page after: from there
      // `guard` keeps it on the web, as any page.
      const popup = disposition === "new-window";
      if (!web(url) && !(popup && url === "about:blank")) return { action: "deny" };
      if (!popup) {
        loadIn(wc, url, "page");
        return { action: "deny" };
      }
      if (!presses.mayOpen()) return { action: "deny" };
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          webPreferences: { partition, ...popupPreferences(pageZoom / 100) },
        },
        // Arroxy's own window, and none for a page that opens one by itself.
        createWindow: (asked) => {
          const { webContents: page } = asked as { readonly webContents: WebContents };
          guard(page);
          if (!presses.opens()) return page;
          return popupWindow(asked, BrowserWindow.fromWebContents(wc) ?? opts.window());
        },
      };
    });
    wc.on("login", (e, _details, auth, answer) => {
      if (!auth.isProxy || proxyAuth.username === undefined) return;
      e.preventDefault();
      answer(proxyAuth.username, proxyAuth.password ?? "");
    });
    // Cut, Copy, Paste and the image entries, as in the window; a link's
    // own menu offers the core's adds.  Save Image As is Explore's own, so
    // its download is told from a page's.
    contextMenu({
      window: wc,
      ...pointerOver(wc),
      showSearchWithGoogle: false,
      showSaveImageAs: false,
      showCopyImageAddress: false,
      showInspectElement: !opts.packaged,
      shouldShowMenu: (_e, p) => !web(p.linkURL),
      append: (_d, p) =>
        p.mediaType === "image" && web(p.srcURL)
          ? [{ type: "separator" }, ...imageItems(wc, p.srcURL)]
          : [],
    });
    wc.on("context-menu", (_e, p) => {
      if (web(p.linkURL))
        void linkMenuFor(wc, p.linkURL, p.mediaType === "image" ? p.srcURL : undefined);
    });
  };

  // Keeps the page the user sees for the next start.  One that goes on out of
  // sight, as to its next video, is kept once it shows again.
  const keepShown = () => {
    const url = view?.webContents.getURL() ?? "";
    if (placed !== undefined && pageProblem === undefined && web(url) && url !== kept.url)
      keep({ url });
  };

  // Lays the page out as wide as `whole`, however narrow its view, by the mode
  // Electron has for trying a page at another size.  Its desktop form, given
  // the size alone, changes nothing else a site can ask of its browser.  It
  // holds for one document's frame, so each new page is told `afresh`, before
  // it first paints.  Electron ends the whole app when the page has no frame to
  // tell, before its first document and once its process has gone.
  let framed = false;
  let laidOut = "";
  const layOut = (afresh = false) => {
    const wc = view?.webContents;
    if (!framed || wc === undefined || wc.isDestroyed() || wc.isCrashed()) return;
    const size =
      whole === undefined || placed === undefined || fullscreen
        ? undefined
        : { width: Math.round(whole), height: Math.round(placed.height) };
    const to = size === undefined ? "" : `${size.width}x${size.height}`;
    // Not on each step of the line's drag, which moves the view's edge alone.
    if (to === laidOut && !(afresh && size !== undefined)) return;
    laidOut = to;
    if (size === undefined) return wc.disableDeviceEmulation();
    // Its types ask for a place too, which would be the one a site reads as its window's.
    wc.enableDeviceEmulation({
      screenPosition: "desktop",
      viewSize: size,
    } as Electron.Parameters);
  };
  const unframed = () => {
    framed = false;
    laidOut = "";
  };

  // Whether the page gets the keyboard once it opens: one the user asked for
  // does, for its search box or its keys, unless they press something in the
  // window first, such as the address.  A page that goes on by itself, as a
  // redirect does, never takes it from the window.
  let givesKeys = false;
  const make = () => {
    const v = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Else each page that opens has it (`givesKeys`).
        focusOnNavigation: false,
      },
    });
    const wc = v.webContents;
    unframed();
    guard(wc);
    layer.watch(wc);
    wc.on("did-start-navigation", (d) => {
      // One that no frame began is the window's, or the person's own way back.
      if (d.isMainFrame && !d.isSameDocument) asked = d.initiator ? undefined : d.url;
      if (d.isMainFrame && !d.isSameDocument && pageProblem !== undefined) {
        pageProblem = undefined;
        tell();
      }
    });
    // Gives the page just opened the keyboard, where it is to have it.
    const giveKeys = () => {
      // In a window behind another app's, the keyboard would bring it to the front.
      if (givesKeys && v.getVisible() && opts.window()?.isFocused() === true) wc.focus();
      givesKeys = false;
    };
    // A site such as YouTube goes from page to page without loading one.
    wc.on("did-navigate-in-page", (_e, _url, mainFrame) => {
      if (mainFrame) giveKeys();
      keepShown();
      tell();
    });
    wc.on("did-start-loading", tell);
    wc.on("did-stop-loading", () => {
      // One that opened no page, such as a file's.
      asked = undefined;
      tell();
    });
    wc.on("did-navigate", () => {
      asked = undefined;
      hideBoxes(wc, true);
      // Chromium keeps zoom per host: each host Explore reaches gets its zoom.
      wc.setZoomFactor(pageZoom / 100);
      // The page before it may have stopped as this one was on its way.
      pageProblem = undefined;
      framed = true;
      layOut(true);
      keepShown();
      giveKeys();
      tell();
    });
    wc.on("did-fail-load", (_e, code, description, _url, mainFrame) => {
      // -3: the load was cut short by another, which is no failure.
      if (!mainFrame || code === -3) return;
      // Never the page: where someone browses goes to no log.
      console.error(`Explore didn't open a page: ${description}`);
      pageProblem = loadProblem(code);
      tell();
    });
    wc.on("render-process-gone", (_e, d) => {
      unframed();
      if (d.reason === "clean-exit") return;
      console.error(`Explore's page stopped: ${d.reason}`);
      pageProblem = { code: "crashed", fix: "reload" };
      tell();
    });
    // A page's fullscreen fills the window, as the window grows into the
    // screen; `place` waits until it ends.
    const fill = () => {
      const w = opts.window();
      if (fullscreen && w !== undefined) v.setBounds({ x: 0, y: 0, ...sizeOf(w) });
    };
    wc.on("enter-html-full-screen", () => {
      fullscreen = true;
      layOut();
      fill();
      opts.window()?.on("resize", fill);
      if (process.platform === "darwin") opts.window()?.on("leave-full-screen", unfill);
    });
    // On a Mac the window leaves full screen by itself, as when closed to the
    // menu bar: the page, told nothing, would stay over the whole window.
    const unfill = () =>
      void wc.executeJavaScript("document.exitFullscreen()").catch(() => undefined);
    const leaveFullscreen = () => {
      fullscreen = false;
      opts.window()?.off("resize", fill);
      opts.window()?.off("leave-full-screen", unfill);
    };
    wc.on("leave-html-full-screen", () => {
      leaveFullscreen();
      if (placed !== undefined) v.setBounds(rounded(placed));
      // A page that crashed leaves full screen first, its frame gone and nothing saying so yet.
      setTimeout(layOut, 0);
    });
    // A page closed in full screen leaves the window there, which on Windows
    // and Linux has no way out of its own.
    wc.once("destroyed", () => {
      const w = opts.window();
      // As the app quits, the window may have gone first.
      if (fullscreen && process.platform !== "darwin" && w?.isDestroyed() === false)
        w.setFullScreen(false);
      leaveFullscreen();
    });
    wc.on("zoom-changed", (_e, d) => step(d === "in" ? 1 : -1));
    wc.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown") return;
      const mac = process.platform === "darwin";
      const primary = mac ? input.meta : input.control;
      const k = input.key;
      const done = () => e.preventDefault();
      if (primary && (k === "=" || k === "+")) return (done(), step(1));
      if (primary && k === "-") return (done(), step(-1));
      if (primary && k === "0") return (done(), zoomTo(100));
      if ((primary && k.toLowerCase() === "r") || k === "F5") return (done(), reload());
      // Option and an arrow move the caret by a word on a Mac.
      const back = mac ? primary && k === "[" : input.alt && k === "ArrowLeft";
      const forward = mac ? primary && k === "]" : input.alt && k === "ArrowRight";
      if (back) return (done(), wc.navigationHistory.goBack());
      if (forward) return (done(), wc.navigationHistory.goForward());
    });
    return v;
  };

  // The clear that runs now, or the last one's end.
  let cleared: Promise<unknown> = Promise.resolve();
  // Ends once no clear runs or waits, one asked for meanwhile too.
  const allCleared = async () => {
    for (let last; last !== cleared;) await (last = cleared);
  };
  // A clear and a copy of old Arroxy's sign-ins take turns, as they are asked
  // for: a clear in the middle of a copy would take the sign-ins copied so far
  // alone.  A copy whose turn lasts too long, as on a core that doesn't
  // answer, no longer keeps a clear waiting; a copy waits for a clear's end,
  // however slow the disk, or it would lose what it set.  After a clear a copy
  // still brings its sign-ins: the person said yes to them, and hasn't had them.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <A>(f: () => Promise<A>, longest?: number): Promise<A> => {
    const ends = turn.then(f);
    turn = turn.then(() => (longest === undefined ? ends.catch(() => {}) : within(longest, ends)));
    return ends;
  };
  // No page goes out before the route is known, the session has its look and
  // a clear has ended, after which it would store something again; of the
  // pages asked for until then, the last opens.
  let opening: { readonly url: string; readonly by?: "person" | undefined } | undefined;
  const load = (url: string, by?: "person") => {
    const first = opening === undefined;
    opening = { url, by };
    asked = url;
    tell();
    if (first)
      void Promise.all([routeReady, looking])
        .then(allCleared)
        .then(() => {
          const last = opening!;
          opening = undefined;
          if (view !== undefined) loadIn(view.webContents, last.url, last.by);
        });
  };
  // The page, made on first use and opened at `first`.
  const viewNow = (first: string, by?: "person") => {
    if (view !== undefined) return view;
    givesKeys = true;
    view = make();
    load(first, by);
    return view;
  };
  const go = (url: string) => {
    if (!web(url)) return;
    givesKeys = true;
    if (view === undefined) viewNow(url, "person");
    else load(url, "person");
  };
  // Hidden and muted while the Explore screen isn't shown.
  const leave = () => {
    placed = undefined;
    layer.clear();
    view?.setVisible(false);
    view?.webContents.setAudioMuted(true);
  };
  // A renderer that reloads or crashes leaves the Explore screen without
  // saying so.
  const follow = (w: BrowserWindow) => {
    // A navigation the window cancels, such as a link dropped on it, never
    // commits, so only a committed one counts.
    w.webContents.on("did-navigate", leave);
    w.webContents.on("render-process-gone", leave);
    w.webContents.on("input-event", (_e, input) => {
      // Control alone silences a screen reader, so it and Shift ask for nothing.
      const { type, key } = input as Electron.InputEvent & { readonly key?: string };
      if (key === "Control" || key === "Shift") return;
      if (["rawKeyDown", "keyDown", "mouseDown", "touchStart"].includes(type)) givesKeys = false;
    });
  };
  // Closes every page, unasked; the next one shown is made anew.
  const closePages = async () => {
    if (view !== undefined) attached?.contentView.removeChildView(view);
    view = undefined;
    asked = undefined;
    signingIn = undefined;
    pageProblem = undefined;
    const closed = [...pages].map(
      (wc) => new Promise<void>((done) => (wc.once("destroyed", () => done()), wc.close())),
    );
    await Promise.all(closed);
  };
  // Everything the session holds; the cookies' removal reaches the core by
  // the push, which then holds none.  A page still open would keep its
  // session storage and could store more, so each is closed first.  It takes
  // both clears: after `clearStorageData` alone, compiled scripts and
  // Chromium's records of servers and sites still name them, and after
  // `clearData` alone, the logs of local storage and service workers.
  const clear = () => {
    // At once, before its turn: no page opened meanwhile opens where the last
    // one was, and one that is waits for the clear (`load`) and stays.
    kept = { ...kept, url: undefined };
    const closed = closePages().then(() => {
      asks = [];
      tell();
    });
    return inTurn(() => closed.then(clearSession));
  };
  // The files come last, so a write that fails stops nothing else from being cleared.
  const clearSession = async () => {
    await ses.clearStorageData();
    await ses.clearData();
    look.forgetHints();
    look.forgetSides();
    await ses.clearAuthCache();
    await ses.cookies.flushStore();
    await within(5_000, pushes.now());
    // With no cookie left, no host holds a part of a copy cut short (`spared`).
    await write({ url: undefined, spared: undefined });
    if (!(await hintsKept.written())) throw new Error("what sites asked for couldn't be cleared");
    if (!(await ledKept.written())) throw new Error("the names of devices couldn't be cleared");
  };
  const reload = () => {
    const wc = view?.webContents;
    if (wc === undefined) return;
    givesKeys = true;
    if (pageProblem?.code === "crashed") loadIn(wc, wc.getURL() || kept.url || "");
    else wc.reload();
  };

  return {
    /** The records Explore follows while a session is open. */
    watches: [
      {
        of: { _tag: "signin", where: {} },
        // One Explore must clear is cleared now; a sign-in Explore was
        // opened for ends once Explore signed the site in, but a visit for
        // access, where the account is signed in all along and its cookies
        // rotate meanwhile, only once the person ends it.
        f: (r: Record<string, unknown>) => {
          const s = read(SignInRecord, r);
          if (waitsForExplore(s)) void pushes.now();
          if (
            signingIn !== undefined &&
            signingIn.action !== "get_access" &&
            s.ref.site === signingIn.site &&
            signedInHere(s, signingIn.since)
          ) {
            signingIn = undefined;
            tell();
          }
        },
      },
      {
        of: { _tag: "profile", where: { state: ["active", "removed"] } },
        f: (r: Record<string, unknown>) => {
          const p = read(ProfileRecord, r);
          profiles.set(p.ref.key, { ...p, record: r });
        },
      },
      {
        of: { _tag: "profile_group", where: {} },
        f: (r: Record<string, unknown>) => {
          const g = read(ProfileGroupRecord, r);
          profileGroups.set(g.ref.key, g);
        },
      },
      {
        of: { _tag: "setting", key: "route" },
        f: (r: Record<string, unknown>) => {
          const route =
            (r["spec"] as { readonly value?: unknown } | undefined)?.value ?? r["shipped"];
          keep({ route, computer: r["computer"] });
          void takeRoute(route, r["computer"]);
        },
      },
    ],
    /** The core while a session is open: Explore pushes its jar at once. */
    connect: (c: ExploreCore | undefined) => {
      core = c;
      // The next session tells them all again, one gone meanwhile left out.
      profiles.clear();
      profileGroups.clear();
      if (c !== undefined) void pushes.now();
    },
    state,
    /**
     * Where the page is (`ExplorePlace`): shown and playing, hidden under
     * something the window draws with its sound playing on, or hidden and
     * muted while the Explore screen isn't shown.
     */
    place: (p: ExplorePlace) => {
      const w = opts.window();
      if (p._tag === "leave" || w === undefined) return leave();
      if (p._tag === "cover") {
        placed = undefined;
        layer.over(false);
        return view?.setVisible(false);
      }
      const v = viewNow(kept.url ?? p.home);
      // Under the toasts' layer, which is there already when a clear had the
      // page made anew.
      if (!w.contentView.children.includes(v)) w.contentView.addChildView(v, 0);
      if (attached !== w) {
        attached = w;
        follow(w);
      }
      // The renderer measures in its CSS pixels, which the window's zoom
      // scales into the content's.
      const zoom = w.webContents.getZoomFactor();
      placed = scaled(p.bounds, zoom);
      whole = p.whole === undefined ? undefined : p.whole * zoom;
      keepShown();
      if (!fullscreen) v.setBounds(rounded(placed));
      layOut();
      v.setVisible(true);
      v.webContents.setAudioMuted(false);
      layer.over(true);
      if (adBlock) void blockAds();
    },
    /** The window's toasts, shown over the page while it shows. */
    toasts: (t: ExploreToasts) => layer.show(t),
    /** A picture of the page as it shows, for the window to show while it covers it. */
    shot: async () => {
      if (view === undefined || !view.getVisible()) return undefined;
      const image = await view.webContents.capturePage();
      return image.isEmpty()
        ? undefined
        : `data:image/jpeg;base64,${image.toJPEG(85).toString("base64")}`;
    },
    do: async (verb: ExploreVerb) => {
      const wc = view?.webContents;
      switch (verb._tag) {
        case "go":
          return go(verb.url);
        case "signIn":
          if (!web(verb.page)) return;
          // As another account: what the core named is removed first, the
          // push that follows leaving the core's copy of Explore's cookies
          // without them, so the page finds no account signed in.
          if (verb.clear !== undefined && verb.clear.length > 0) {
            for (const r of removalsForHosts(await ses.cookies.get({}), verb.clear))
              await ses.cookies.remove(r.url, r.name);
            look.forgetHints(verb.clear);
            await ses.cookies.flushStore();
            await within(5_000, pushes.now());
          }
          signingIn = {
            site: verb.site,
            since: Date.now(),
            ...(verb.action === undefined ? {} : { action: verb.action }),
            ...(verb.task === undefined ? {} : { task: verb.task }),
          };
          go(verb.page);
          return tell();
        case "answerDownload": {
          const ask = asks.find((a) => a.id === verb.id);
          asks = asks.filter((a) => a !== ask);
          if (ask !== undefined && verb.take) addAfterPush(ask.call, "window");
          tell();
          return;
        }
        case "endSignIn":
          signingIn = undefined;
          return tell();
        case "back":
          givesKeys = true;
          return wc?.navigationHistory.goBack();
        case "forward":
          givesKeys = true;
          return wc?.navigationHistory.goForward();
        case "reload":
          return reload();
        case "adBlock":
          return setAdBlock(verb.on);
        case "pageZoom":
          zoomTo(zoomOf(verb.pageZoom));
          return;
        case "push":
          return void (await within(5_000, pushes.now()));
        case "clearData": {
          const ends = clear();
          cleared = ends.catch(() => {});
          return ends;
        }
        case "removeCookies": {
          const gone = removals(await ses.cookies.get({}), verb.cookies);
          for (const r of gone) await ses.cookies.remove(r.url, r.name);
          look.forgetHints(gone.map((r) => new URL(r.url).hostname));
          await ses.cookies.flushStore();
          return void (await within(5_000, pushes.now()));
        }
      }
    },
    /** Hands the jar to the core now; rejects where it couldn't be told. */
    push,
    /** Runs a copy of old Arroxy's sign-ins, whole, once no clear runs, and holds the next clear back until it ends. */
    copying: <A>(f: () => Promise<A>) => inTurn(f, turnFor),
    /** The hosts `spare` last kept, over a restart too. */
    spared: () => kept.spared,
    spare: (hosts: ReadonlyArray<string> | undefined) => write({ spared: hosts }),
    /**
     * Takes the sign-ins old Arroxy's Explore left in `from`, old Arroxy's
     * data folder, which is only read, and hands them to the core with the
     * jar; none for the hosts `signedIn` names (`cookiesToTake`).  How Explore
     * was set up there comes with them (`settingsToTake`).  Answers why
     * they can't be read, having taken none, or undefined once the core
     * holds them; rejects when the core couldn't be told, after which
     * another call finishes the job, since repeating it is harmless.
     */
    takeOld: async (from: string, signedIn: ReadonlyArray<string>) => {
      const old = oldExploreCookies(from, copies, Date.now());
      if (old._tag === "unreadable") return old.reason;
      const set = settingsToTake(oldExploreSettings(from), kept);
      if (set.url !== undefined) keep({ url: set.url });
      if (set.pageZoom !== undefined) zoomTo(set.pageZoom);
      if (set.adBlock !== undefined) void setAdBlock(set.adBlock);
      let refused = 0;
      for (const c of cookiesToTake(old.cookies, await ses.cookies.get({}), signedIn))
        // One Chromium refuses costs that one; the core sees which sites
        // the rest sign in.
        await ses.cookies.set(c).catch(() => void refused++);
      if (refused > 0) console.error(`Explore refused ${refused} of old Arroxy's cookies`);
      await ses.cookies.flushStore();
      if (core === undefined) throw new Error("no session with the core is open");
      await push();
      return undefined;
    },
    /** Explore's cookies as the list shows them, without their values. */
    cookies: async () => listedCookies(await ses.cookies.get({})),
    /** Pushes once more before the app quits, never waiting long. */
    flush: async () => {
      pushes.stop();
      await within(2_000, push());
      await ses.cookies.flushStore().catch(() => {});
      await within(1_000, ledKept.written());
    },
  };
};

export type Explore = ReturnType<typeof explore>;

const scaled = (b: Bounds, z: number) => ({
  x: b.x * z,
  y: b.y * z,
  width: b.width * z,
  height: b.height * z,
});
const rounded = (b: Bounds) => ({
  x: Math.round(b.x),
  y: Math.round(b.y),
  width: Math.round(b.width),
  height: Math.round(b.height),
});
const sizeOf = (w: BrowserWindow) => {
  const [width = 0, height = 0] = w.getContentSize();
  return { width, height };
};

/** The window's own right-click menus. */
export const windowMenus = (window: BrowserWindow, packaged: boolean) =>
  contextMenu({
    window,
    showSearchWithGoogle: false,
    showSaveImageAs: true,
    showCopyImageAddress: true,
    showInspectElement: !packaged,
  });

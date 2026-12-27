// What Explore shows sites of itself.  **Explore shows sites exactly what
// the stock Chromium this Electron is built on shows;** nothing it sends or
// a page reads names Electron or Arroxy, and it lacks FedCM alone.  Why: Google refuses a sign-in
// from a browser that claims Chrome but lacks Chromium's `window.chrome`,
// and passes one that names Electron; any token only some apps send marks
// their users as a group, which every site could single out, while the
// stock presentation is shared by every Chromium user.
// - The user agent: Chromium's reduced one, with no Electron or app token,
//   app-wide as Electron's fallback, which also reaches cross-site frames,
//   workers, the app's window and its own requests (`net`, the updater).
// - Languages: the app's locale alone, as Chromium reports one, in the
//   `Accept-Language` header here, in `navigator.languages` by the `look/`
//   extension and in a dedicated worker's by the debugger
//   (`workerLanguage.ts`); Electron adds the system's whole list to every page.
// - Client hints: Electron sends none on navigations, which every Chromium
//   does, and ignores `Accept-CH` and `Critical-CH`; the session adds what
//   Chromium sends (`clientHints.ts`).
// - window.chrome, permission answers and `navigator.share`: the `look/`
//   extension fills them in every frame.
// - Blink features stock Chromium lacks are switched off.
// - FedCM, the browser's own sign-in dialog, is switched off though stock
//   Chromium has it: Electron has its interface and no dialog, so a site's
//   Google button that found it (Pinterest's) opened nothing.  Where it finds
//   none, it opens Google's window.
// Each Electron update needs a manual Google sign-in in Explore and a
// comparison of what a page reads against Chrome for Testing of the same
// version.
//
// This module owns the session's `webRequest` listeners that Explore needs,
// since Electron keeps one listener per event: the ad blocker's run from here
// (`Look.ads`), never by its own `enableBlockingInSession`, and so do the
// checks that keep sites from local addresses (`localGuard.ts`), always on
// and first.

import type { ElectronBlocker } from "@ghostery/adblocker-electron";
import type { App, Session, WebContents, WebFrameMain } from "electron";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { workersSpeak } from "./workerLanguage.ts";
import { type AskedFrame, frameAnswers } from "./frameAnswers.ts";
import { isPage, loadedAhead, localGuard, type Network } from "./localGuard.ts";
import {
  type Connection,
  type Container,
  clientHints,
  type EnvironmentValues,
  type Hint,
  hintValue,
  hintFeatures,
  networkFor,
  networkHints,
  secure,
  type UaValues,
  uaHints,
} from "./clientHints.ts";

/**
 * Chromium's reduced user agent (chromium.org/updates/ua-reduction): one
 * frozen platform per system, whatever its version or processor, and the
 * major version alone, so no token names Electron or the app.
 */
export const stockUserAgent = (major: number, platform: NodeJS.Platform): string => {
  const system =
    platform === "darwin"
      ? "Macintosh; Intel Mac OS X 10_15_7"
      : platform === "win32"
        ? "Windows NT 10.0; Win64; x64"
        : "X11; Linux x86_64";
  return `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
};

/**
 * The `Accept-Language` list Chromium sends for a browser whose language is
 * `locale`: the locale, then its language alone when it has a region
 * (`en-US` is `en-US,en`); Electron numbers the weights.
 */
export const acceptLanguages = (locale: string): string => {
  const base = locale.split("-")[0] ?? locale;
  return base === locale ? locale : `${locale},${base}`;
};

/**
 * The `Accept-Language` header Electron writes for a list: each language
 * after the first one tenth less weighty than the one before (a list of ten
 * or fewer, as `acceptLanguages` gives).
 */
export const acceptLanguageHeader = (list: string): string =>
  list
    .split(",")
    .map((language, i) => (i === 0 ? language : `${language};q=${(1 - i / 10).toFixed(1)}`))
    .join(",");

// Chromium's brand list, seeded by the major version, without a branded
// browser's own brand (components/embedder_support/user_agent_utils.cc,
// GenerateBrandVersionList and GetGreasedUserAgentBrandVersion).
const greaseChars = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"];
const greaseVersions = ["8", "99", "24"];
const brands = (major: number) => {
  const grease = `"Not${greaseChars[major % 11]}A${greaseChars[(major + 1) % 11]}Brand";v="${greaseVersions[major % 3]}"`;
  const chromium = `"Chromium";v="${major}"`;
  return major % 2 === 0 ? `${grease}, ${chromium}` : `${chromium}, ${grease}`;
};

/**
 * The low-entropy client hints Chromium sends on every request to a
 * secure origin, as headers: brands, mobile and platform.
 */
export const lowEntropyHints = (major: number, platform: NodeJS.Platform) => ({
  "sec-ch-ua": brands(major),
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": `"${platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux"}"`,
});

/**
 * A request's headers with Chromium's low-entropy hints added where Chromium
 * sends them and Electron doesn't: a navigation, of a page or a frame, to a
 * secure origin.
 */
export const withHints = (
  d: {
    readonly url: string;
    readonly resourceType: string;
    readonly requestHeaders: Record<string, string>;
  },
  hints: Record<string, string>,
): Record<string, string> => {
  const nav = d.resourceType === "mainFrame" || d.resourceType === "subFrame";
  const has = Object.keys(d.requestHeaders).some((k) => k.toLowerCase() === "sec-ch-ua");
  return nav && !has && secure(d.url) ? { ...hints, ...d.requestHeaders } : d.requestHeaders;
};

type Headers = Record<string, string | Array<string>>;

// Whether an answer may show a page: any but a redirect and a download, as
// Chromium tells them.  Those keep their headers as they came, since Electron
// writes changed ones anew and a name in an old encoding wouldn't survive it.
const shows = (d: { readonly statusCode: number; readonly responseHeaders?: Headers }): boolean => {
  const all = (name: string) =>
    Object.entries(d.responseHeaders ?? {}).flatMap(([k, v]) =>
      k.toLowerCase() === name ? v : [],
    );
  const [kind, ...more] = all("content-disposition");
  return !(
    ([301, 302, 303, 307, 308].includes(d.statusCode) && all("location").length > 0) ||
    (kind !== undefined && more.length === 0 && /^\s*attachment\s*(;|$)/i.test(kind))
  );
};

// A page's headers, with the one that has Chromium count the page as one from
// the internet, whatever address it came from.
const ofSite = (headers: Headers = {}): Headers => {
  const name =
    Object.keys(headers).find((k) => k.toLowerCase() === "content-security-policy") ??
    "Content-Security-Policy";
  return { ...headers, [name]: [headers[name] ?? [], "treat-as-public-address"].flat() };
};

const extension = fileURLToPath(new URL("./look", import.meta.url));

/** What the session's hooks need from Explore's side. */
export interface Surroundings {
  /** The page area in CSS pixels; none while no page is shown. */
  readonly viewport: () => { readonly width: number; readonly height: number } | undefined;
  /** The device pixel ratio of the page area, or of the main display while none is shown. */
  readonly ratio: () => number;
  readonly dark: () => boolean;
  readonly reducedMotion: () => boolean;
  readonly reducedTransparency: () => boolean;
  /** What the origins asked in an earlier run, and where to put what they ask now. */
  readonly kept: {
    readonly was: unknown;
    readonly changed: (now: Record<string, ReadonlyArray<string>>) => void;
  };
  /** The origins a local address answered for in an earlier run, and where to put them now (`localGuard.ts`). */
  readonly led: Network["led"];
  /** The session's windows, a popup's included. */
  readonly pages: () => ReadonlyArray<WebContents>;
  /** A web contents of the session that shows no page, to ask `navigator` of. */
  readonly probe: () => WebContents;
}

/** The ad blocker's two request hooks. */
export type Ads = Pick<ElectronBlocker, "onBeforeRequest" | "onHeadersReceived">;

/** What a session set up by the look gives its owner. */
export interface Look {
  /** Resolves once the session's pages get the look and what an earlier run kept of devices was dropped, or couldn't be within `droppedWaitMs` (`localGuard.ts`). */
  readonly ready: Promise<void>;
  /** Puts the ad blocker's hooks in or, with none, takes them out. */
  readonly ads: (blocker: Ads | undefined) => void;
  /** Gives the workers of a web contents of the session the one language (`workerLanguage.ts`). */
  readonly watch: (page: WebContents) => void;
  /** Drops what sites asked for: all, or the ones of `hosts` and their subdomains. */
  readonly forgetHints: (hosts?: ReadonlyArray<string>) => void;
  /** Forgets which names led to a local address and which to a public one. */
  readonly forgetSides: () => void;
}

// What the probe's `navigator` says once: the user agent's values and the
// computer's memory.
const askNavigator = (inProbe: (script: string) => Promise<unknown>) =>
  inProbe(`(async () => ({
    ua: await navigator.userAgentData.getHighEntropyValues(${JSON.stringify(Object.values(uaHints))}),
    deviceMemory: navigator.deviceMemory,
  }))()`) as Promise<{ readonly ua: UaValues; readonly deviceMemory: number }>;

// What the network estimator says as the probe's page sees it.
const connectionScript = `({ effectiveType: navigator.connection.effectiveType, rtt: navigator.connection.rtt, downlink: navigator.connection.downlink })`;

// How long a reading of the network's estimate stands, and how long one is
// waited for.
const connectionStaleMs = 5_000;
const connectionWaitMs = 2_000;

// How long a request waits for a frame to say what it knows; a frame whose
// own thread is blocked on that request never does (frameAnswers.ts).
const frameWaitMs = 250;

// How long a request waits to learn whether a name leads to a local address.
const localNameWaitMs = 2_000;

// How long the first page waits for what an earlier run kept of devices to be
// dropped.  A request to such a name waits on, whatever this is.
const droppedWaitMs = 5_000;

/**
 * Sets the app-wide parts, which must come before the app is ready, and
 * returns what sets a browsing session up.
 */
export const chromiumLook = (app: App): ((ses: Session, around: Surroundings) => Look) => {
  app.commandLine.appendSwitch("disable-blink-features", "XSLT,FedCm");
  // Chromium reads a repeated switch's last value only: every feature the
  // app turns off goes in this one or the one above.
  app.commandLine.appendSwitch("disable-features", "Fledge,AdInterestGroupAPI");
  // A site's page opens no WebRTC connection to a local address written as a
  // number: Chromium asks for a permission first, which Explore gives no page.
  // It doesn't look at where a name leads, nor at `0.0.0.0`, nor at a device's
  // public address.  Electron switches Chromium's check of requests off for
  // good, so those are `localGuard.ts`'s; this part has a switch of its own.
  app.commandLine.appendSwitch("enable-blink-features", "LocalNetworkAccessWebRTC");
  const major = Number(process.versions.chrome.split(".")[0]);
  const userAgent = stockUserAgent(major, process.platform);
  app.userAgentFallback = userAgent;
  const low = lowEntropyHints(major, process.platform);
  return (ses, around) => {
    // The app's locale is the one language a page sees; the `look/` extension
    // cuts `navigator.languages` to the first of Electron's list, which is it.
    const acceptLanguage = acceptLanguages(app.getLocale());
    const languageHeader = acceptLanguageHeader(acceptLanguage);
    const bareLanguage = app.getLocale();
    ses.setUserAgent(userAgent, acceptLanguage);
    const hints = clientHints(around.kept);
    let ads: Ads | undefined;
    // The origins of the pages and frames on their way in each window until it
    // rests: by its frame from a navigation's start or redirect to its request,
    // which the guard then holds, and by that request from its answer on, since
    // a page may be shown much later, when its process is busy.  One a service
    // worker answers makes no request.  A window that never rests keeps them all,
    // which only refuses more.
    const coming = new Map<number, Map<string, string>>();
    const comes = (page: WebContents | undefined, by: string, url: string) => {
      const origin = URL.parse(url)?.origin;
      if (page === undefined || page.isDestroyed() || origin === undefined) return;
      const here = coming.get(page.id) ?? new Map<string, string>();
      coming.set(page.id, here.set(by, origin));
    };
    const byFrame = (frame: WebFrameMain | null | undefined) => `frame ${frame?.frameTreeNodeId}`;
    const byRequest = (d: { readonly id: number }) => `request ${d.id}`;
    const alive = () => around.pages().filter((wc) => !wc.isDestroyed() && !wc.isCrashed());
    const guard = localGuard(
      {
        addresses: async (host) =>
          (await ses.resolveHost(host)).endpoints.map((endpoint) => endpoint.address),
        direct: async (url) => (await ses.resolveProxy(url)) === "DIRECT",
        own: () =>
          Object.values(networkInterfaces()).flatMap((all) =>
            (all ?? []).map(({ address }) => address),
          ),
        // A shared worker may outlive its page (`extendedLifetime`); any window
        // lists them all.
        open: (origin) =>
          [...coming.values()].some((here) => [...here.values()].includes(origin)) ||
          alive().some(
            (wc, i) =>
              wc.mainFrame.framesInSubtree.some((f) => f.origin === origin) ||
              (i === 0 &&
                wc.getAllSharedWorkers().some((w) => URL.parse(w.url)?.origin === origin)),
          ),
        loading: (besides) => alive().some((wc) => wc.id !== besides && wc.isLoading()),
        drop: (origin) =>
          ses.clearData({
            origins: [origin],
            dataTypes: ["cache", "serviceWorkers"],
            avoidClosingConnections: true,
            // This origin's in another site's page too, and no other's in its own.
            originMatchingMode: "origin-in-all-contexts",
          }),
        led: around.led,
      },
      localNameWaitMs,
    );
    // What `navigator` says is read by the first request that needs it, from
    // a web contents of its own, so no request waits on a page's renderer.
    // The probe stays for the app's run: the network's estimate is read from
    // it again when a request needs it and the reading is a few seconds old,
    // and Blink varies what a page reads by a number it draws for each renderer
    // process, so a new one would move every site's numbers.
    let page: Promise<WebContents> | undefined;
    let current: WebContents | undefined;
    const salt = 1 + Math.floor(Math.random() * 21);
    const start = async () => {
      const p = around.probe();
      current = p;
      const gone = () => {
        if (current === p) {
          current = undefined;
          page = undefined;
        }
      };
      p.once("destroyed", gone);
      p.once("render-process-gone", () => {
        gone();
        if (!p.isDestroyed()) p.close();
      });
      try {
        // A secure page, where `userAgentData` exists; any file of the shell will do.
        await p.loadURL(new URL("./look/manifest.json", import.meta.url).href);
      } catch (e) {
        p.close();
        throw e;
      }
      return p;
    };
    const inProbe = async (script: string): Promise<unknown> => {
      const mine = (page ??= start().catch((e: unknown) => {
        page = undefined;
        throw e;
      }));
      return (await mine).executeJavaScript(script);
    };
    let navigator: Promise<Awaited<ReturnType<typeof askNavigator>> | undefined> | undefined;
    const ask = () =>
      (navigator ??= askNavigator(inProbe).catch((e: unknown) => {
        console.error("Explore's client hints:", e);
        navigator = undefined;
        return undefined;
      }));
    // The network's estimate: no request waits for it.  Until the first
    // reading is in, a request carries what Chromium's carries before it has
    // an estimate, as the first page after a start does there.
    let reading: Connection = { effectiveType: "4g", rtt: 0, downlink: 10 };
    let readAt = Number.NEGATIVE_INFINITY;
    let reads = false;
    const connection = (): Connection => {
      if (!reads && Date.now() - readAt >= connectionStaleMs) {
        reads = true;
        readAt = Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, no) => {
          timer = setTimeout(no, connectionWaitMs, new Error("no reading in time"));
        });
        Promise.race([inProbe(connectionScript) as Promise<Connection>, late])
          .then(
            (c) => void (reading = c),
            (e: unknown) => console.error("Explore's client hints:", e),
          )
          .finally(() => {
            clearTimeout(timer);
            reads = false;
          });
      }
      return reading;
    };

    const valuesOf = async (
      wanted: ReadonlyArray<Hint>,
      host: string,
    ): Promise<Record<string, string> | undefined> => {
      const n = await ask();
      if (n === undefined) return undefined;
      const network = wanted.some((h) => (networkHints as ReadonlyArray<string>).includes(h))
        ? connection()
        : undefined;
      const view = around.viewport();
      const env: EnvironmentValues = {
        dark: around.dark(),
        reducedMotion: around.reducedMotion(),
        reducedTransparency: around.reducedTransparency(),
        deviceMemory: n.deviceMemory,
        viewportWidth: view?.width ?? 0,
        viewportHeight: view?.height ?? 0,
        pixelRatio: around.ratio(),
        connection: networkFor(host, network ?? reading, salt),
      };
      const out: Record<string, string> = {};
      for (const h of wanted) {
        const needsView = /^(sec-ch-)?viewport-(width|height)$/.test(h);
        if (needsView && view === undefined) continue;
        out[h] = hintValue(h, n.ua, env);
      }
      return out;
    };

    // What only a frame's parent can say, which the frame's navigation waits
    // for: what its page lets its element say of it.  The script runs in the
    // parent's own world, where the page could see its calls; a parent whose
    // thread waits on a request of its own never answers, so the navigation
    // waits `frameWaitMs` at most.  What a frame's own policy enables is
    // `answers`'.
    const inFrame = <T>(frame: WebFrameMain, script: string): Promise<T | undefined> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<undefined>((r) => (timer = setTimeout(r, frameWaitMs, undefined)));
      return Promise.race([frame.executeJavaScript(script) as Promise<T>, late])
        .catch(() => undefined)
        .finally(() => clearTimeout(timer));
    };
    // What each frame's document enables, asked as it commits.
    const answers = frameAnswers(hintFeatures, frameWaitMs);
    const asked = (frame: WebFrameMain): AskedFrame => ({
      node: frame.frameTreeNodeId,
      url: frame.url,
      run: (script) => frame.executeJavaScript(script),
    });
    const heard = new WeakSet<WebContents>();
    const hearCommits = (wc: WebContents) => {
      if (heard.has(wc)) return;
      heard.add(wc);
      wc.on("did-frame-navigate", (_e, url, _code, _text, isMain, processId, routingId) => {
        // Asked only where its requests may need it: a page script could
        // see the call, which stock Chromium never makes.
        if (isMain || !secure(url) || hints.asked(wc.getURL()).length === 0) return;
        const frame = wc.mainFrame.framesInSubtree.find(
          (f) => f.processId === processId && f.routingId === routingId,
        );
        if (frame !== undefined) answers.committed(asked(frame));
      });
    };
    // The element a frame is in, read for each navigation: the parent's, found
    // by the frame's place among the parent's frames.  An iframe inside a
    // shadow root isn't found.
    const containerOf = (frame: WebFrameMain): Promise<Container | undefined> => {
      const parent = frame.parent;
      if (parent === null || parent === undefined) return Promise.resolve(undefined);
      const place = parent.frames.findIndex((f) => f.frameTreeNodeId === frame.frameTreeNodeId);
      if (place < 0) return Promise.resolve(undefined);
      return inFrame<Container>(
        parent,
        `(() => { const w = window.frames[${place}]; const e = w && [...document.querySelectorAll("iframe,frame")].find((e) => e.contentWindow === w); return e ? { allow: e.getAttribute("allow"), src: e.src, embedder: location.origin } : undefined; })()`,
      );
    };

    ses.webRequest.onBeforeSendHeaders((d, answer) => {
      if (loadedAhead(d)) return answer({ cancel: true });
      // A worker the debugger told its language writes that bare language
      // (`workerLanguage.ts`); the session's header is the one every request
      // of Chromium's has.  A header a page set itself stays, but for one
      // that is exactly the bare locale, which no request tells from a worker's.
      const language = Object.keys(d.requestHeaders).find(
        (k) => k.toLowerCase() === "accept-language",
      );
      const fixed =
        language !== undefined && d.requestHeaders[language] === bareLanguage
          ? { ...d.requestHeaders, [language]: languageHeader }
          : d.requestHeaders;
      const headers = withHints({ ...d, requestHeaders: fixed }, low);
      const carries = Object.keys(d.requestHeaders).some((k) => k.toLowerCase() === "sec-ch-ua");
      const fail = (e: unknown) => {
        console.error("Explore's client hints:", e);
        answer({ requestHeaders: headers });
      };
      try {
        const request = {
          id: d.id,
          url: d.url,
          resourceType: d.resourceType,
          carriesHints: carries || headers !== fixed,
          top: d.webContents?.getURL(),
          initiator: d.initiatorOrigin,
          mainFrame: d.frame?.parent === null,
        };
        // Besides what the page asked, a request of a frame or from one needs
        // what the frame says.
        const frame = d.frame ?? undefined;
        if (d.webContents !== undefined) hearCommits(d.webContents);
        const features = hints.asked(request.top);
        const said: Promise<Partial<Parameters<typeof hints.forRequest>[0]>> =
          frame === undefined || frame.parent === null || features.length === 0 || !secure(d.url)
            ? Promise.resolve({})
            : d.resourceType === "subFrame"
              ? containerOf(frame).then((container) => ({ container }))
              : request.carriesHints
                ? answers
                    .enabled(asked(frame), features, new URL(d.url).origin)
                    .then((enabled) => ({ frame: enabled ?? new Set<string>() }))
                : Promise.resolve({});
        void said
          .then((more) => hints.forRequest({ ...request, ...more }))
          .then(async (asked) =>
            asked.length === 0 ? {} : await valuesOf(asked, new URL(d.url).hostname),
          )
          .then((more) => answer({ requestHeaders: { ...more, ...headers } }), fail);
      } catch (e) {
        fail(e);
      }
    });

    // A request no hook answers waits for ever.
    const unchecked = (answer: (r: { cancel: boolean }) => void) => (e: unknown) => {
      console.error("Explore's request checks:", e);
      answer({ cancel: true });
    };
    ses.webRequest.onBeforeRequest((d, answer) => {
      if (isPage(d) && d.webContentsId !== undefined) {
        const here = coming.get(d.webContentsId);
        here?.delete(byFrame(d.frame));
        here?.delete(byRequest(d));
      }
      guard
        .refusesRequest(d)
        .then((refused) => {
          if (refused) answer({ cancel: true });
          else if (ads !== undefined) ads.onBeforeRequest(d, answer);
          else answer({});
        })
        .catch(unchecked(answer));
    });

    ses.webRequest.onHeadersReceived((d, answer) => {
      // Answered with a redirect to the same address, which Electron follows as
      // a new request.
      const askAgain = () =>
        answer({
          statusLine: "HTTP/1.1 307 Internal Redirect",
          responseHeaders: { Location: [d.url] },
        });
      const received = (asSite: boolean) => {
        if (isPage(d)) comes(d.webContents, byRequest(d), d.url);
        const { again } = hints.heard({
          id: d.id,
          url: d.url,
          method: d.method,
          resourceType: d.resourceType,
          headers: d.responseHeaders ?? {},
        });
        const passed: typeof answer = (r) =>
          answer(
            asSite && shows(d)
              ? { ...r, responseHeaders: ofSite(r.responseHeaders ?? d.responseHeaders) }
              : r,
          );
        const pass = () => (ads !== undefined ? ads.onHeadersReceived(d, passed) : passed({}));
        if (!again) return pass();
        // A response that lacked what its page needs is asked for again, now
        // with the hints; the page never sees the first response, but its
        // navigation timing counts the redirect, which Chromium's own repeat
        // doesn't.
        return ask().then((n) => (n === undefined ? pass() : askAgain()));
      };
      guard
        .checkAnswer(d)
        .then((verdict) =>
          verdict === "refused"
            ? answer({ cancel: true })
            : verdict === "again"
              ? askAgain()
              : received(verdict === "as a site's"),
        )
        .catch(unchecked(answer));
    });

    return {
      ready: Promise.all([
        ses.extensions.loadExtension(extension),
        Promise.race([guard.ready, new Promise((late) => setTimeout(late, droppedWaitMs))]),
      ]).then(() => {}),
      watch: (page) => {
        const { id } = page;
        page.on("did-start-navigation", (d) => {
          if (!d.isSameDocument) comes(page, byFrame(d.frame), d.url);
        });
        page.on("did-redirect-navigation", (d) => comes(page, byFrame(d.frame), d.url));
        page.on("did-stop-loading", () => coming.delete(id));
        page.once("destroyed", () => coming.delete(id));
        workersSpeak(page.debugger, { userAgent, acceptLanguage: bareLanguage });
      },
      forgetHints: hints.forget,
      forgetSides: guard.forget,
      ads: (blocker) => {
        ads = blocker;
      },
    };
  };
};

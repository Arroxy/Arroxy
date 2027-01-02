// Keeps a site open in Explore from this computer and the devices beside it.
// **A page gets something from a local address only when it came from one
// itself:** what a site's page asks of one is refused, without a question.  A
// page the person opens at a local address works, and gets its files.
//
// The address that answers decides, since a name's look-up here isn't shared
// with the request:
// - before a request goes (`refusesRequest`): an address written as a number,
//   `localhost`, a name only a home or a company network answers for, and a
//   name that leads to a local address where the request could do something
//   before its answer is seen: over plain http, over a socket, and over https
//   when it does more than read.  A name server slower than `waitMs` lets the
//   https one through;
// - at its answer (`checkAnswer`): a local address, whatever its name.
//   **An origin keeps the side, local or public, that first answered for it;**
//   an answer from the other is refused, the window's own page included.  A
//   page that asks for something while no answer told its side, as one from
//   the cache, a service worker or a proxy, is a site's.
//
// **A name turns local only once nothing of it from before is left:** no page
// or shared worker of its origin runs, no other window is loading a page, and
// what the session kept of it is dropped, since a kept page would otherwise
// read the device as the device's own.  On the same terms a side is learned
// anew once this computer's addresses changed, as on another network.  All are
// forgotten with the browsing data.
//
// **What was kept of a name a device answered for lasts one run:** the names go
// on to the next (`led`), which drops the files and service workers of each as
// it starts, before a page or file is asked of it (`ready`, and each request).
// Cookies and what a page stored stay, so a home server keeps its sign-in.
//
// It covers the requests Electron's hooks show; WebRTC's connections are
// Chromium's to refuse, as far as it does (`chromiumLook.ts`).  Behind a proxy the names are the proxy's to
// look up.  A name that answers this look-up with one address and Chromium's
// own a moment later with another gets its request through: an http one's
// answer is then refused, a plain socket's isn't.
//
// Refused though harmless:
// - a device's page in a frame with no origin of its own (sandboxed);
// - a device's page, by name, that came from the cache or a service worker: it
//   can ask for nothing.  What was kept of it is dropped then, so the second
//   opening after reaches the device;
// - by name, until this computer's addresses change or the browsing data is
//   cleared, a server that is public in one place and local in another, and an
//   http site a Wi-Fi's sign-in page answered for first;
// - what a company's page with a public name asks of a name only its network
//   answers for.
//
// A device's first page under a name is asked for twice, so a link that works
// once, as one to a home server's new password may, is spent if it is that one.
//
// Plain Node: no Electron import.

import { isHomeName, isMadeUp, type Side, sidesAround } from "@arroxy/os/localAddress";

/** What the guard asks of the session, whose look-ups and route the pages share. */
export interface Network {
  /** The addresses a name leads to; it may fail or take long. */
  readonly addresses: (host: string) => Promise<ReadonlyArray<string>>;
  /** Whether a request for this address goes out with no proxy between. */
  readonly direct: (url: string) => Promise<boolean>;
  /** The addresses this computer has now; it may fail. */
  readonly own: () => ReadonlyArray<string>;
  /** Whether a page, a frame or a shared worker of this origin runs or is on its way; it may fail. */
  readonly open: (origin: string) => boolean;
  /** Whether a window but this one (`webContentsId`) is loading a page; it may fail. */
  readonly loading: (besides: number | undefined) => boolean;
  /** Drops the files kept of this origin alone, and its service workers. */
  readonly drop: (origin: string) => Promise<void>;
  /** The origins a local address answered for, kept from one run to the next. */
  readonly led: {
    /** As the last run left them, whatever its file held. */
    readonly was: unknown;
    /** Called with all of them after each change, to keep. */
    readonly changed: (now: ReadonlyArray<string>) => void;
  };
}

/** What Electron tells of a request, as the guard needs it. */
export interface GuardedRequest {
  readonly url: string;
  readonly method: string;
  readonly resourceType: string;
  /** The window that asks, none for a worker. */
  readonly webContentsId?: number | undefined;
  /** The origin of the page or worker that asks: `null` for one with no origin of its own, none for Arroxy's own requests. */
  readonly initiatorOrigin?: string | undefined;
}

/**
 * What becomes of an answer.
 * - `again`: the page is to be asked for once more, its first answer unseen,
 *   since that one may be a kept page the device only said hasn't changed
 *   (304), which no hook tells from a new one.
 * - `as a site's`: it passes, and Chromium is to be told that the page is a
 *   site's, which it would take for a local one by its address: a proxy's here
 *   or one a VPN app made up.
 */
export type Verdict = "passes" | "as a site's" | "refused" | "again";

/** The checks; neither fails. */
export interface LocalGuard {
  /** Resolves once what an earlier run kept of devices was dropped or couldn't be: a page a service worker answers makes no request to hold. */
  readonly ready: Promise<void>;
  /** Whether the request is to be cancelled. */
  readonly refusesRequest: (r: GuardedRequest) => Promise<boolean>;
  /** `ip` is the address that answered.  Electron gives it, though its types don't say so; none for a socket. */
  readonly checkAnswer: (r: GuardedRequest & { readonly ip?: string }) => Promise<Verdict>;
  /** Forgets the side of every name, the ones kept for the next run too. */
  readonly forget: () => void;
}

/** Whether a request is for a page: a window's, a frame's, or one an `<object>` may show. */
export const isPage = (r: { readonly resourceType: string }): boolean =>
  ["mainFrame", "subFrame", "object"].includes(r.resourceType);

/**
 * Whether these are the headers of a page a site has loaded ahead, unseen
 * (speculation rules).  Explore loads none, as a Chromium with preloading
 * switched off: only its headers tell one from a page the person opens.
 */
export const loadedAhead = (r: {
  readonly resourceType: string;
  readonly requestHeaders: Readonly<Record<string, string>>;
}): boolean =>
  r.resourceType === "mainFrame" &&
  Object.entries(r.requestHeaders).some(
    ([name, value]) => name.toLowerCase() === "sec-purpose" && value.startsWith("prefetch"),
  );

// The origins of web pages in what a file held.
const originsIn = (kept: unknown): ReadonlyArray<string> =>
  Array.isArray(kept)
    ? kept.filter(
        (o): o is string =>
          typeof o === "string" && /^https?:/.test(o) && URL.parse(o)?.origin === o,
      )
    : [];

// `ask`, whose calls for a key share the one still under way for it; one that
// ended is asked again.
const sharing = <T>(ask: (key: string) => Promise<T>) => {
  const underway = new Map<string, Promise<T>>();
  return (key: string): Promise<T> => {
    const mine =
      underway.get(key) ??
      (async () => ask(key))().finally(() => {
        underway.delete(key);
      });
    underway.set(key, mine);
    return mine;
  };
};

/**
 * A guard for one session.  A request waits at most `waitMs` for a name's
 * look-up, since a name that doesn't resolve can take the system 14 seconds.
 * With none in time it goes on, as its answer is still checked, but a socket,
 * whose isn't, and an http request that does more than read are refused.
 */
export const localGuard = (network: Network, waitMs: number): LocalGuard => {
  // The side of each origin with a name: where this computer was when it last
  // answered, or that no answer told it and a page of it only asked.
  const sides = new Map<string, { readonly side: Side; readonly told: number | undefined }>();
  const { sideOf, written, placeNow } = sidesAround(network.own);
  // The origins to keep for the next run: those a device answered for in this
  // one, and the last run's until what was kept of them is dropped.
  const led = new Set(originsIn(network.led.was));
  const keep = (origin: string, side: Side) => {
    sides.set(origin, { side, told: placeNow() });
    if (led.has(origin) === (side === "local")) return;
    if (side === "local") led.add(origin);
    else led.delete(origin);
    network.led.changed([...led]);
  };

  // A page asks for many files at once, each of which needs its route.  A
  // proxy script is told only the origin of an https address, but the whole of
  // an http one.
  const route = sharing(network.direct);
  const direct = ({ protocol, origin, href }: URL) =>
    route(/^(https|wss):$/.test(protocol) ? `${origin}/` : href).catch(() => true);
  const addresses = sharing(network.addresses);
  const drop = sharing(network.drop);

  // The last run's origins until what was kept of them is dropped: begun at
  // once, and where that failed again at each request, which is refused till
  // it works.
  const stale = new Set(led);
  const fresh = async (origin: string): Promise<boolean> => {
    if (!stale.has(origin)) return true;
    try {
      await drop(origin);
      if (stale.delete(origin) && led.delete(origin)) network.led.changed([...led]);
      return true;
    } catch (e) {
      console.error("What Explore kept of a name:", e);
      return false;
    }
  };
  const ready = Promise.all([...stale].map(fresh)).then(() => {});

  const targetIsLocal = async (r: GuardedRequest): Promise<boolean> => {
    const url = new URL(r.url);
    const says = written(url.hostname);
    if (says !== undefined) return says === "local";
    const kept = sides.get(url.origin);
    const known = kept?.told === undefined ? undefined : kept.side;
    // Over https only a server with the name's certificate answers, so the
    // side it had stands, and a request that only reads is checked at its
    // answer: a look-up here would be a second one for nearly every request of
    // every site.
    const reads = r.method === "GET" || r.method === "HEAD";
    if (url.protocol === "https:" && (known === "public" || (known === undefined && reads)))
      return false;
    // Behind a proxy a look-up would tell the name to this computer's name server.
    if (!(await direct(url))) return false;
    if (known === "local") return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => (timer = setTimeout(done, waitMs, undefined)));
    const found = await Promise.race([addresses(url.hostname).catch(() => undefined), late]);
    clearTimeout(timer);
    return found === undefined
      ? url.protocol.startsWith("ws") || (url.protocol === "http:" && !reads)
      : found.some((address) => sideOf(address) === "local");
  };

  const askerIsLocal = (origin: string): boolean => {
    if (origin === "null") return false;
    const says = written(new URL(origin).hostname);
    if (says !== undefined) return says === "local";
    // A page is up that no answer told the side of (above): a site's.
    if (!sides.has(origin)) sides.set(origin, { side: "public", told: undefined });
    return sides.get(origin)?.side === "local";
  };

  // Whether a site's page asks for something of its own, not for the window's
  // next page.
  const siteAsks = (r: GuardedRequest): boolean =>
    r.initiatorOrigin !== undefined &&
    !askerIsLocal(r.initiatorOrigin) &&
    r.resourceType !== "mainFrame";

  // Whether a page asks by a name only a home network answers for, with a name
  // of another kind itself.  A company's page asks its neighbours so, through a
  // proxy too: those go by the other checks.
  const asksHome = (r: GuardedRequest): boolean =>
    isHomeName(new URL(r.url).hostname) &&
    (r.initiatorOrigin === "null" || !isHomeName(new URL(r.initiatorOrigin ?? r.url).hostname));

  // Whether nothing of an origin is left, once what was kept of it is dropped,
  // but for what the window that asks shows next.
  const emptied = async (origin: string, window: number | undefined): Promise<boolean> => {
    try {
      await drop(origin);
      return !network.open(origin) && !network.loading(window);
    } catch (e) {
      console.error("What Explore kept of a name:", e);
      return false;
    }
  };

  // A page refused what it asks of its own origin is a kept one whose name
  // leads elsewhere now: dropped, it isn't shown a second time.  Once in a
  // place is enough, and a page that asks on and on makes no work.
  const dropped = new Map<string, number>();
  const dropsKept = (r: GuardedRequest) => {
    const { origin } = new URL(r.url);
    if (r.initiatorOrigin !== origin || dropped.get(origin) === placeNow()) return;
    dropped.set(origin, placeNow());
    drop(origin).catch((e: unknown) => console.error("What Explore kept of a name:", e));
  };

  return {
    ready,
    refusesRequest: async (r) => {
      if (!(await fresh(URL.parse(r.url)?.origin ?? ""))) return true;
      const refused =
        /^(http|ws)s?:/.test(r.url) && siteAsks(r) && (asksHome(r) || (await targetIsLocal(r)));
      if (refused) dropsKept(r);
      return refused;
    },
    checkAnswer: async (r) => {
      const url = new URL(r.url);
      const { origin } = url;
      const says = written(url.hostname);
      const page = isPage(r);
      // For an answer whose address isn't the server's: a proxy's, or none.
      const unseen = () =>
        page && (says ?? sides.get(origin)?.side) !== "local" ? "as a site's" : "passes";
      if (r.ip === undefined || r.ip === "") return unseen();
      const side = sideOf(r.ip);
      // What says its own side was checked before the request went.
      if (says !== undefined) return side === "local" ? unseen() : "passes";
      const pub = (): Verdict => {
        keep(origin, "public");
        return page && isMadeUp(r.ip ?? "") ? "as a site's" : "passes";
      };
      const was = sides.get(origin);
      if (side === "public" && was?.side === "public" && was.told !== undefined) return pub();
      // Behind a proxy the address is the proxy's, often this computer's own.
      if (!(await direct(url))) return unseen();
      if (side === "public" && sides.get(origin)?.side !== "local") return pub();
      if (siteAsks(r)) {
        dropsKept(r);
        return "refused";
      }
      const known = sides.get(origin);
      if (known?.side === side) {
        keep(origin, side);
        return "passes";
      }
      if (known?.told === placeNow()) return "refused";
      // Another answer may have told the side meanwhile.
      if ((await emptied(origin, r.webContentsId)) && sides.get(origin) === known)
        keep(origin, side);
      if (sides.get(origin)?.side !== side) return "refused";
      return page && r.method === "GET" ? "again" : "passes";
    },
    forget: () => {
      sides.clear();
      dropped.clear();
      stale.clear();
      led.clear();
      network.led.changed([]);
    },
  };
};

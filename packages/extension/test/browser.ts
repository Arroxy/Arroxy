// A made-up browser around the whole background, for what no test can have a
// real one do: a private window, and a permission the person gives or takes
// back.  Hand-written, modelled on Chrome's: a tab's address is told only
// where the extension may see the site, and a port and a message carry the
// browser's own word for who opened them.  Arroxy behind it answers as
// `core` says.

import { vi } from "vitest";
import type { Permissions, Port, Sender } from "../src/browser.ts";
import type { Ask, Told } from "../src/kinds.ts";

type Obj = { readonly [k: string]: unknown };
type Hear = (...args: ReadonlyArray<never>) => unknown;
const ID = "arroxy";
const OWN = `chrome-extension://${ID}/`;

const event = () => {
  const all = new Set<Hear>();
  return {
    addListener: (f: Hear) => void all.add(f),
    removeListener: (f: Hear) => void all.delete(f),
    fire: (...args: ReadonlyArray<unknown>) =>
      [...all].map((f) => (f as (...a: ReadonlyArray<unknown>) => unknown)(...args)),
  };
};
const area = () => {
  const kept: { [k: string]: unknown } = {};
  return {
    kept,
    get: async () => structuredClone(kept),
    set: async (x: Obj) => void Object.assign(kept, structuredClone(x)),
    remove: async () => {},
  };
};
/** Both ends of a line, as `Port` says one. */
const line = (name: string, sender?: Sender) => {
  const [near, far] = [event(), event()];
  const [nearEnds, farEnds] = [event(), event()];
  const port = (mine: typeof near, theirs: typeof near, ends: typeof near, others: typeof near) =>
    ({
      name,
      ...(sender ? { sender } : {}),
      onMessage: mine,
      onDisconnect: ends,
      postMessage: (m: unknown) => queueMicrotask(() => theirs.fire(structuredClone(m))),
      disconnect: () => queueMicrotask(() => others.fire()),
    }) as unknown as Port;
  return [port(near, far, nearEnds, farEnds), port(far, near, farEnds, nearEnds)] as const;
};

export interface Answers {
  /** What the core answers to a call, and under `page` a page's script to a look; nothing it says: an empty answer. */
  readonly [call: string]: (payload: Obj) => unknown;
}

/** Loads the background into a browser of its own; `before`: one that was quit, whose disk and permissions it has. */
export const openBrowser = async (
  core: Answers = {},
  before?: { readonly local: ReturnType<typeof area>; readonly permitted: Set<string> },
) => {
  const { local, permitted } = before ?? { local: area(), permitted: new Set<string>() };
  const session = area();
  const tabs = new Map<number, { url: string; incognito: boolean }>();
  /** What each tab's page was sent. */
  const told = new Map<number, Array<Obj>>();
  let documents = 0;
  const calls: Array<{ readonly call: string; readonly payload: Obj }> = [];
  const windows: Array<string> = [];
  /** What a page's script answers of each frame: whether it stood still. */
  let stood = true;
  let badge: string | undefined;
  const events = {
    connect: event(),
    message: event(),
    added: event(),
    removed: event(),
    tabGone: event(),
    clicked: event(),
    started: event(),
  };
  const sees = (url: string) =>
    permitted.has("*://*/*") ||
    [...permitted].some((o) =>
      new URL(url).hostname.endsWith(o.replace(/^\*:\/\/\*\.|\/\*$/g, "")),
    );
  const tabOf = (id: number, whole = false) => {
    const t = tabs.get(id)!;
    return {
      id,
      windowId: 1,
      incognito: t.incognito,
      ...(whole || sees(t.url) ? { url: t.url } : {}),
    };
  };
  const host = (): Port => {
    const [near, far] = line("host");
    let watch = 0;
    far.onMessage.addListener((raw) => {
      const m = raw as Obj & { readonly id: number; readonly payload: Obj };
      if ("hello" in m)
        return far.postMessage({
          hello: { contracts: [1, 1], app: "1.5.0", state: { is: "ready" } },
        });
      if ("call" in m) {
        calls.push({ call: String(m["call"]), payload: m.payload });
        const answer = Promise.resolve(core[String(m["call"])]?.(m.payload) ?? {});
        return void answer.then((ok) => far.postMessage({ id: m.id, ok }));
      }
      if ("watch" in m) {
        watch = m.id;
        for (const e of (core["watch"]?.(m.payload) as ReadonlyArray<Obj>) ?? [])
          far.postMessage({ id: watch, event: e });
      }
    });
    return near;
  };
  const quiet = async () => undefined;
  const nothing = event();
  vi.stubGlobal("__HOST_NAME__", "com.arroxy.browser");
  vi.stubGlobal("browser", undefined);
  vi.stubGlobal("chrome", {
    runtime: {
      id: ID,
      getURL: (p: string) => OWN + p,
      getManifest: () => ({ version: "1" }),
      connectNative: host,
      onConnect: events.connect,
      onMessage: events.message,
      onInstalled: nothing,
      onStartup: events.started,
    },
    storage: { local, session },
    tabs: {
      create: async () => ({ id: 99, windowId: 1, incognito: false }),
      update: quiet,
      get: async (id: number) => tabOf(id),
      query: async (of: Obj) =>
        of["active"] ? [...tabs.keys()].slice(-1).map((id) => tabOf(id, true)) : [],
      sendMessage: async (tab: number, m: Obj) => {
        told.set(tab, [...(told.get(tab) ?? []), m]);
        switch (m["is"]) {
          case "still":
            return stood;
          case "look":
            return core["page"]?.(m) ?? { title: "", things: [] };
          // As a page's script may say it, whatever it is.
          case "clicked":
            return {
              thing: {
                link: new URL("/clicked", tabs.get(tab)!.url).href,
                title: "",
                kind: "file",
              },
            };
          default:
            return 0;
        }
      },
      onRemoved: events.tabGone,
      onUpdated: nothing,
    },
    windows: { create: async ({ url }: { readonly url: string }) => void windows.push(url) },
    scripting: {
      executeScript: async () => [],
      registerContentScripts: quiet,
      unregisterContentScripts: quiet,
    },
    action: {
      setIcon: quiet,
      setBadgeText: async ({ text, tabId }: { readonly text: string; readonly tabId?: number }) => {
        if (tabId === undefined) badge = text;
      },
      setBadgeBackgroundColor: quiet,
      setTitle: quiet,
    },
    contextMenus: { create: () => 0, removeAll: quiet, onClicked: events.clicked },
    commands: { getAll: async () => [], onCommand: nothing },
    permissions: {
      contains: async ({ origins = [], permissions = [] }: Permissions) =>
        origins.every((o) => permitted.has("*://*/*") || permitted.has(o)) &&
        permissions.every((p) => permitted.has(p)),
      getAll: async () => ({ origins: [...permitted].filter((p) => p.includes("://")) }),
      remove: async ({ origins = [], permissions = [] }: Permissions) => {
        takeBack(...origins, ...permissions);
        return true;
      },
      onAdded: events.added,
      onRemoved: events.removed,
    },
    cookies: {
      getAll: async ({
        domain,
        storeId,
      }: {
        readonly domain: string;
        readonly storeId: string;
      }) => [{ name: "session", value: "made-up", domain, hostOnly: true, path: "/", storeId }],
    },
    alarms: { create: quiet, clear: quiet, onAlarm: nothing },
    extension: { isAllowedIncognitoAccess: async () => true },
    i18n: { getMessage: (k: string) => k, getUILanguage: () => "en" },
  });
  const takeBack = (...origins: ReadonlyArray<string>) => {
    const had = origins.filter((o) => permitted.delete(o));
    if (had.length) events.removed.fire({ origins: had });
  };
  vi.resetModules();
  await import("../src/background/index.ts");
  if (before) events.started.fire();

  /** A page of ours opens its line and shows `key`: what it was told, and its presses. */
  const openOwn = (name: string, path: string, key: string, sender: Partial<Sender> = {}) => {
    const [near, far] = line(name, {
      id: ID,
      url: OWN + path,
      origin: OWN.slice(0, -1),
      ...sender,
    });
    let now: Told = {};
    near.onMessage.addListener((m) => {
      now = { ...now, ...(m as Told) };
    });
    let shut = false;
    near.onDisconnect.addListener(() => {
      shut = true;
    });
    const ask = (m: Ask) => near.postMessage(m);
    events.connect.fire(far);
    ask({ is: "key", key });
    return {
      told: () => now,
      ask,
      /** Whether it was turned away. */
      shut: () => shut,
      /** Its page is gone. */
      leave: () => near.disconnect(),
    };
  };
  return {
    calls,
    /** What lies on the disk, and in the browser's memory, as text. */
    disk: () => JSON.stringify(local.kept),
    memory: () => JSON.stringify(session.kept),
    permit: (...origins: ReadonlyArray<string>) => {
      for (const o of origins) permitted.add(o);
      events.added.fire({ origins });
    },
    takeBack,
    /** What the toolbar's icon says over every page. */
    badge: () => badge,
    /** What the browser allows now. */
    permitted: () => [...permitted].toSorted(),
    /** Whether pages' scripts say from now on that a frame stood still. */
    stands: (is: boolean) => {
      stood = is;
    },
    /** Opens a page with the extension's script in it. */
    page: async (tab: number, url: string, incognito = false) => {
      tabs.set(tab, { url, incognito });
      const sender = { id: ID, url, origin: new URL(url).origin, tab: tabOf(tab, true) };
      // A page's script names its document itself, and hears nothing of what the tab's last one was told.
      const doc = `doc${++documents}`;
      const from = told.get(tab)?.length ?? 0;
      const toldHere = () => told.get(tab)?.slice(from) ?? [];
      /** `frame`: 0 is the page itself.  Undefined where nobody takes the message. */
      const sayFrom = (frameId: number, m: Obj) =>
        new Promise<Obj | undefined>((done) => {
          const taken = events.message.fire({ doc, ...m }, { ...sender, frameId }, done);
          if (!taken.includes(true)) done(undefined);
        });
      const say = async (m: Obj) => (await sayFrom(0, m))!;
      const hung = (what: string) =>
        toldHere().findLast((m) => m["is"] === "hang" && m["what"] === what)?.["frame"] as
          | string
          | undefined;
      await say({ is: "here", url });
      return {
        say,
        sayFrom,
        /** What the page's script heard last of whether the button may stand there. */
        may: () => toldHere().findLast((m) => m["is"] === "may")?.["on"],
        /** The frames its script was last told to hang. */
        menu: () => hung("menu"),
        card: () => hung("card"),
        /** Whether it was told to take the card away. */
        closed: () => toldHere().some((m) => m["is"] === "close" && m["what"] === "card"),
      };
    },
    /** A press in the browser's own menu. */
    click: (tab: number, c: Obj) => void events.clicked.fire(c, tabOf(tab, true)),
    /** Quits the browser and starts it again. */
    restart: () => openBrowser(core, { local, permitted }),
    close: (tab: number) => {
      tabs.delete(tab);
      events.tabGone.fire(tab);
    },
    popup: () => openOwn("popup", "view.html", ""),
    /** Our toolbar's window as a site's page puts it into a frame. */
    popupIn: (tab: number) =>
      openOwn("popup", "view.html", "", { frameId: 5, tab: tabOf(tab, true) }),
    /** The window of ours that was opened last. */
    window: () => openOwn("window", "view.html", windows.at(-1)!.split("#")[1]!),
    frame: (tab: number, path: string) =>
      openOwn("frame", path.split("?")[0]!.split("#")[0]!, path.split("#")[1]!, {
        frameId: 5,
        tab: tabOf(tab, true),
      }),
  };
};

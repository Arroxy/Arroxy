// The sites whose sign-in the person lets Arroxy use (background/signins.ts),
// in a made-up browser beside a made-up core, as no real one takes a
// permission back or is closed on cue.  Both are hand-written: the browser
// modelled on Chrome's and Firefox's, and the core on the contract's
// `CookiePush` and `ExtensionSignIn`.  What becomes of them together with the
// core's own sign-ins is signins.story.test.ts's, beside the core's tests.

import { beforeEach, expect, it, vi } from "vitest";
import { makeAlarms } from "../src/background/alarms.ts";
import { makePermits } from "../src/background/permits.ts";
import { makePlaces } from "../src/background/places.ts";
import { makeSignIns } from "../src/background/signins.ts";
import type { Browser, Cookie, Permissions, Tab } from "../src/browser.ts";
import type { Answer, Channel, Standing } from "../src/channel.ts";

const SITE = "kites.example";
type Obj = { readonly [k: string]: unknown };
interface Push {
  readonly cookies: ReadonlyArray<{ readonly name: string }>;
  readonly place: string;
  readonly pressed?: true;
  readonly stop?: true;
}

beforeEach(() => {
  vi.useFakeTimers();
  return () => void vi.useRealTimers();
});
const soon = () => vi.advanceTimersByTimeAsync(0);

/** The browser's storage, which outlives the extension's background. */
const area = (kept: { [k: string]: unknown } = {}) => ({
  kept,
  /** What it can't do for now. */
  fails: undefined as "get" | "set" | "once" | undefined,
  async get() {
    if (this.fails === "once") {
      this.fails = undefined;
      throw new Error("it can't be read just now");
    }
    if (this.fails === "get") throw new Error("it can't be read");
    return structuredClone(kept);
  },
  async set(x: Obj) {
    if (this.fails === "set") throw new Error("it is full");
    Object.assign(kept, structuredClone(x));
  },
  remove: async () => {},
});
const cookie = (name: string, more: Partial<Cookie> = {}): Cookie => ({
  name,
  value: "made-up",
  domain: SITE,
  path: "/",
  hostOnly: true,
  secure: true,
  httpOnly: true,
  storeId: "0",
  ...more,
});

/** One core, which the browsers of a test share. */
const makeCore = () => {
  const held = new Map<string, { place: string; wanted?: true }>();
  const pushes: Array<Push> = [];
  const watches = new Set<{ readonly places: ReadonlyArray<string>; tell: () => void }>();
  const core = {
    held,
    pushes,
    standing: { is: "ready" } as Standing,
    /** What becomes of what is pressed for. */
    state: "kept" as "kept" | "signed_out" | "unread",
    /** The downloads of the extension's that are to end yet, and until when a count of them waits. */
    unended: 0,
    counted: Promise.resolve(),
    watched: () => watches.size > 0,
    tell: () => {
      for (const w of watches) w.tell();
    },
  };
  const said = (site: string, places: ReadonlyArray<string>) => {
    const its = held.get(site);
    const mine = its !== undefined && places.includes(its.place);
    return {
      _tag: "signin",
      ref: { _tag: "signin", site },
      domains: [SITE, "kites.test"],
      ...(mine ? { state: core.state } : {}),
      ...(mine && its.wanted ? { wanted: true } : {}),
    };
  };
  const took = (site: string, p: Push): string | undefined => {
    const its = held.get(site);
    if (p.pressed === true) {
      if (core.state === "signed_out") return "not_signed_in";
      held.set(site, { place: p.place });
    } else if (its?.place !== p.place) return "not_held";
    else if (p.stop === true) held.delete(site);
    else held.set(site, { place: p.place });
    return undefined;
  };
  const answers = async (call: string, payload: Obj): Promise<Answer> => {
    if (core.standing.is !== "ready") return { failed: "not_ready" };
    if (call === "get") return { ok: said((payload["ref"] as { site: string }).site, []) };
    if (call === "find") {
      const of = payload["of"] as { _tag: string; where: { ids: [string]; places: [string] } };
      const total = core.unended;
      if (of._tag === "task") await core.counted;
      return of._tag === "task"
        ? { ok: { records: [], total } }
        : { ok: { records: of.where.ids.map((s) => said(s, of.where.places)) } };
    }
    const [item] = payload["batch"] as [{ ref: { site: string }; patch: { push: Push } }];
    pushes.push(item.patch.push);
    const no = took(item.ref.site, item.patch.push);
    return { ok: { results: [{ skipped: no === undefined ? [] : [{ code: no }] }] } };
  };
  /** A browser's line to it. */
  const channel = () => {
    const hears = new Set<(s: Standing) => void>();
    return {
      standing: () => core.standing,
      onStanding: (f: (s: Standing) => void) => void hears.add(f),
      call: answers,
      watch: (payload: unknown, hear: (e: unknown) => void) => {
        const { where } = (payload as { of: { where: { ids: [string]; places: [string] } } }).of;
        const w = {
          places: where.places,
          tell: () => {
            for (const s of where.ids) hear({ _tag: "record", record: said(s, where.places) });
          },
        };
        watches.add(w);
        return () => void watches.delete(w);
      },
      is: (s: Standing) => {
        core.standing = s;
        for (const f of hears) f(s);
      },
    };
  };
  return Object.assign(core, { channel });
};
type Core = ReturnType<typeof makeCore>;

/** A browser with the extension in it, whose background may start again on the same `disk`. */
const open = async (
  core: Core,
  of: {
    readonly firefox?: true;
    readonly disk?: { [k: string]: unknown };
    readonly fails?: "get" | "set";
    /** How many of its first questions about permissions fail. */
    readonly unsure?: number;
    readonly forgets?: "once";
  } = {},
) => {
  const permitted = new Set<string>();
  const removed = new Set<() => void>();
  const added = new Set<() => void>();
  const rings = new Set<(a: { name: string }) => void>();
  let alarm: ReturnType<typeof setTimeout> | undefined;
  const jar: Array<Cookie> = [cookie("session")];
  const tabs = new Map<number, Partial<Tab>>([
    [1, { cookieStoreId: "firefox-default" }],
    [2, { incognito: true, cookieStoreId: "firefox-private" }],
    [3, { cookieStoreId: "firefox-container-1" }],
  ]);
  const local = area(of.disk);
  local.fails = of.fails;
  /** How many more of its questions about permissions fail. */
  const asks = { fail: of.unsure ?? 0 };
  const session = area();
  session.fails = of.forgets;
  const names = (p: Permissions) => [
    ...(p.origins ?? []),
    ...(p.permissions ?? []),
    ...(p.data_collection ?? []),
  ];
  const takeBack = (...gone: ReadonlyArray<string>) => {
    if (gone.filter((x) => permitted.delete(x)).length) for (const f of removed) f();
  };
  const b = {
    runtime: { getURL: () => (of.firefox ? "moz-extension://a/" : "chrome-extension://a/") },
    storage: { local, session },
    tabs: {
      get: async (id: number) => ({ id, windowId: 1, incognito: false, ...tabs.get(id) }),
    },
    cookies: {
      getAll: async ({ domain, storeId }: { domain: string; storeId: string }) => {
        return permitted.has("cookies")
          ? jar.filter((c) => c.domain === domain && c.storeId === storeId)
          : [];
      },
    },
    permissions: {
      contains: async (p: Permissions) => {
        if (asks.fail > 0) {
          asks.fail -= 1;
          throw new Error("no answer");
        }
        return names(p).every((x) => permitted.has(x));
      },
      getAll: async () => ({ origins: [...permitted].filter((x) => x.includes("://")) }),
      remove: async (p: Permissions) => {
        takeBack(...names(p));
        return true;
      },
      onRemoved: { addListener: (f: () => void) => void removed.add(f) },
      onAdded: { addListener: (f: () => void) => void added.add(f) },
    },
    alarms: {
      create: async (name: string, { delayInMinutes }: { delayInMinutes: number }) => {
        clearTimeout(alarm);
        alarm = setTimeout(() => {
          for (const f of rings) f({ name });
        }, delayInMinutes * 60_000);
      },
      onAlarm: { addListener: (f: (a: { name: string }) => void) => void rings.add(f) },
    },
  } as unknown as Browser;
  const permit = () => {
    for (const x of [`*://*.${SITE}/*`, "*://*.kites.test/*", "cookies"]) permitted.add(x);
    if (of.firefox) permitted.add("authenticationInfo");
    for (const f of added) f();
  };
  // As it was allowed in the life before.
  permit();
  const channel = core.channel();
  const signIns = makeSignIns(
    b,
    channel as unknown as Channel,
    makePermits(b.permissions),
    makePlaces(b),
    makeAlarms(b.alarms),
    () => {},
  );
  await signIns.ready;
  await soon();
  return {
    signIns,
    channel,
    jar,
    permitted,
    permit,
    takeBack,
    local,
    disk: local.kept,
    /** Turns the site on, as the person presses in a tab. */
    on: async (tab = 1) => {
      permit();
      const about = await signIns.about("kites");
      return "no" in about ? about.no : (await signIns.use(about, tab))?.no;
    },
    sites: () => signIns.list().map((s) => s.site),
  };
};
/** What a push said of its cookies. */
const sent = (core: Core) =>
  core.pushes.map((p) => [
    ...p.cookies.map((c) => c.name),
    ...(p.pressed ? ["pressed"] : []),
    ...(p.stop ? ["stop"] : []),
  ]);

// What keeps the person's cookies theirs: each row breaks one promise alone.
it.each<
  readonly [
    string,
    (b: Awaited<ReturnType<typeof open>>, core: Core) => Promise<unknown>,
    { readonly sent: ReadonlyArray<ReadonlyArray<string>>; readonly on: boolean; no?: string },
  ]
>([
  [
    "a site's cookies go out as it is turned on, but those it keeps inside another",
    async (b) => {
      b.jar.push(cookie("inside", { partitionKey: { topLevelSite: "https://other.example" } }));
      return b.on();
    },
    { sent: [["session", "pressed"]], on: true },
  ],
  [
    "nothing goes out from a private tab",
    async (b) => {
      b.jar.push(cookie("private", { storeId: "firefox-private" }));
      return b.on(2);
    },
    { sent: [], on: false, no: "private_sign_in" },
  ],
  [
    "a site whose cookies sign no one in isn't turned on, and the person is told",
    async (b, core) => {
      core.state = "signed_out";
      return b.on();
    },
    { sent: [["session", "pressed"]], on: false, no: "not_signed_in" },
  ],
  [
    "nothing goes out where the browser can't write down that it did, and the person is told",
    async (b) => {
      b.local.fails = "set";
      return b.on();
    },
    { sent: [], on: false, no: "not_saved" },
  ],
  [
    "a permission the person takes back stops the site in Arroxy too",
    async (b) => {
      await b.on();
      b.takeBack("cookies");
      await soon();
    },
    { sent: [["session", "pressed"], ["stop"]], on: false },
  ],
  [
    "a permission that is gone, though the browser told no one, sends nothing",
    async (b) => {
      await b.on();
      b.permitted.delete(`*://*.${SITE}/*`);
      const no = (await b.signIns.again("kites"))?.no;
      await soon();
      return no;
    },
    { sent: [["session", "pressed"], ["stop"]], on: false, no: "not_allowed" },
  ],
  [
    "a site is sent again as a download is about to use it, and never with no one asking",
    async (b, core) => {
      await b.on();
      b.signIns.follow(true, false);
      core.tell();
      await soon();
      core.held.get("kites")!.wanted = true;
      core.tell();
      await soon();
    },
    { sent: [["session", "pressed"], ["session"]], on: true },
  ],
])("%s", async (_, does, { sent: out, on, no }) => {
  const core = makeCore();
  const b = await open(core);
  expect(await does(b, core)).toBe(no);
  expect(sent(core)).toEqual(out);
  expect(b.sites()).toEqual(on ? ["kites"] : []);
  expect(core.held.has("kites")).toBe(on);
  // The permission goes back with the last site that needed it.
  expect(b.permitted.has("cookies")).toBe(on);
});

it("Firefox's own permission for sign-ins counts beside the one for cookies, and a tab's container is its place", async () => {
  const core = makeCore();
  const b = await open(core, { firefox: true });
  b.jar.push(cookie("session", { storeId: "firefox-default" }));
  b.jar.push(cookie("work", { storeId: "firefox-container-1" }));
  expect(await b.on()).toBeUndefined();
  expect(await b.on(3)).toBeUndefined();
  expect(sent(core)).toEqual([
    ["session", "pressed"],
    ["work", "pressed"],
  ]);
  const [one, two] = core.pushes.map((p) => p.place);
  expect(one).not.toBe(two);
  expect(b.sites()).toEqual(["kites"]);
  b.takeBack("authenticationInfo");
  await soon();
  expect(b.sites()).toEqual([]);
  expect(core.held.size).toBe(0);
});

it("a Stop pressed while Arroxy is closed is listed, and told once it is there, after the browser started again too", async () => {
  const core = makeCore();
  const b = await open(core);
  await b.on();
  b.channel.is({ is: "closed" });
  await b.signIns.off("kites");
  const stopping = [{ site: "kites", domains: [SITE, "kites.test"], state: "stopping" }];
  expect([b.signIns.list(), b.permitted.has("cookies")]).toEqual([stopping, false]);
  const next = await open(core, { disk: b.disk });
  await soon();
  expect([next.signIns.list(), core.held.size]).toEqual([stopping, 1]);
  // Nobody opens the line for it but the extension, now and then.
  core.standing = { is: "ready" };
  await vi.advanceTimersByTimeAsync(60_000);
  expect([next.sites(), core.held.size]).toEqual([[], 0]);
});

it("the core is listened to until the last of the extension's downloads has ended, in its next life and once Arroxy was missing for a while too", async () => {
  const core = makeCore();
  const b = await open(core);
  await b.on();
  expect(core.watched()).toBe(false);
  core.unended = 2;
  b.signIns.follow(false, true);
  await soon();
  expect(core.watched()).toBe(true);
  // The download this window followed has ended; another of its list hasn't.
  b.signIns.follow(false, false);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(core.watched()).toBe(true);
  // As while an update replaces it: nothing is asked of a host that isn't there.
  b.channel.is({ is: "missing" });
  await soon();
  expect(core.watched()).toBe(false);
  b.channel.is({ is: "ready" });
  await soon();
  expect(core.watched()).toBe(true);
  core.unended = 0;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(core.watched()).toBe(false);
  core.unended = 1;
  await open(core, { disk: b.disk });
  await soon();
  expect(core.watched()).toBe(true);
});

it("a count of downloads asked before the latest began says nothing of it, so Arroxy can ask for its sign-in still", async () => {
  const core = makeCore();
  const b = await open(core);
  await b.on();
  await vi.advanceTimersByTimeAsync(60_000);
  b.signIns.begun();
  await soon();
  const { promise, resolve } = Promise.withResolvers<void>();
  core.counted = promise;
  // As Arroxy is there again it is asked how many go on, and then one more begins.
  b.channel.is({ is: "ready" });
  await soon();
  b.signIns.begun();
  resolve();
  await soon();
  expect(core.watched()).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(core.watched()).toBe(false);
});

it("a list of sites the browser can't read stays as it is, and the person is told of it, at a press too", async () => {
  const core = makeCore();
  const b = await open(core);
  await b.on();
  const was = structuredClone(b.disk);
  const next = await open(core, { disk: b.disk, fails: "get" });
  expect([next.signIns.isUnread(), await next.on()]).toEqual([true, "not_saved"]);
  expect((await next.signIns.off("kites"))?.no).toBe("stop_not_saved");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(next.disk).toEqual(was);
  expect((await open(core, { disk: b.disk })).sites()).toEqual(["kites"]);
});

it("what the browser allowed for a press that never reached the extension goes back, and nothing that a site still needs", async () => {
  const b = await open(makeCore());
  // Our window closed while the browser still asked.
  b.permit();
  await vi.advanceTimersByTimeAsync(60_000);
  expect([...b.permitted]).toEqual([]);
  await b.on();
  await vi.advanceTimersByTimeAsync(60_000);
  expect([b.permitted.has("cookies"), b.permitted.has(`*://*.${SITE}/*`)]).toEqual([true, true]);
});

it.each([
  ["a question about its permission", { unsure: 1 }],
  ["the first look at its memory", { forgets: "once" }],
] as const)("a site stays on where %s fails as the browser starts", async (_, how) => {
  const core = makeCore();
  const b = await open(core);
  await b.on();
  const next = await open(core, { disk: b.disk, ...how });
  await vi.advanceTimersByTimeAsync(60_000);
  expect([next.sites(), core.held.size]).toEqual([["kites"], 1]);
  expect((await next.signIns.again("kites"))?.no).toBeUndefined();
});

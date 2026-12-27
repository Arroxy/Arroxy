import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadedAhead, localGuard } from "../src/localGuard.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// A home network: a router, a player and a store by name, two sites, what each
// name leads to (`names`), and this computer's own addresses.
const home = (
  over: {
    readonly direct?: boolean;
    // The names the last run kept, and what each drop then waits for.
    readonly led?: unknown;
    readonly drops?: Promise<void>;
  } = {},
) => {
  const names = new Map([
    ["router.test", ["192.168.1.1"]],
    ["player.test", ["fd12::7"]],
    ["store.test", ["2001:db8:1:2::7", "192.168.1.7"]],
    ["site.test", ["203.0.113.5"]],
    ["cdn.test", ["2001:db8::9"]],
    ["both.site.test", ["203.0.113.5", "192.168.1.1"]],
  ]);
  const asked: Array<string> = [];
  const route = { direct: over.direct !== false };
  const own = {
    addresses: [
      "127.0.0.1",
      "::1",
      "192.168.1.20",
      "198.18.0.1",
      "fd12::20",
      "2001:db8:1:2::20",
      "fe80::20",
    ],
  };
  // The origins with a page open, whether another window loads one, and the
  // origins whose kept files were dropped.
  const shown = { origins: new Set<string>(), loading: false };
  const dropped: Array<string> = [];
  // The names kept for the next run.
  const led = { now: over.led };
  const guard = localGuard(
    {
      addresses: (host) => {
        asked.push(host);
        const found = names.get(host);
        return found === undefined ? new Promise(() => {}) : Promise.resolve(found);
      },
      direct: () => Promise.resolve(route.direct),
      own: () => own.addresses,
      open: (origin) => shown.origins.has(origin),
      loading: () => shown.loading,
      drop: (origin) => {
        dropped.push(origin);
        return over.drops ?? Promise.resolve();
      },
      led: { was: over.led, changed: (now) => void (led.now = now) },
    },
    2_000,
  );
  const from = (
    initiatorOrigin: string | undefined,
    url: string,
    resourceType = "xhr",
    method = "GET",
  ) => ({ url, method, resourceType, initiatorOrigin });
  const refusesAnswer = async (r: Parameters<typeof guard.checkAnswer>[0]) =>
    (await guard.checkAnswer(r)) === "refused";
  // Whether the window gets the page `url`, sent there by the person or by
  // `initiatorOrigin`, when `ip` answers for it.
  const opens = async (url: string, ip: string, initiatorOrigin?: string) => {
    const page = from(initiatorOrigin, url, "mainFrame");
    return !(await guard.refusesRequest(page)) && !(await refusesAnswer({ ...page, ip }));
  };
  return {
    guard,
    names,
    asked,
    route,
    own,
    shown,
    dropped,
    led,
    from,
    opens,
    refusesAnswer,
  };
};

it("a site's request for this computer or a device beside it, however its address is written, is refused before it goes; one for a public address goes", async () => {
  const { guard, from } = home();
  const refused = (url: string) => guard.refusesRequest(from("http://site.test", url));
  for (const url of [
    "http://127.0.0.1:8080/",
    "https://127.0.0.1/",
    "ws://127.0.0.1:9222/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://0.0.0.0/",
    "http://localhost:3000/",
    "http://app.localhost./",
    "http://[::1]/",
    "http://[::ffff:192.168.1.1]/",
    "http://[fe80::1]/",
    "http://[fc00:f853::2]/",
    "https://192.168.1.1/",
    "http://10.0.0.8/",
    "http://172.16.4.4/",
    "http://100.64.0.1/",
    "http://169.254.169.254/",
    "http://router.test/",
    "ws://player.test/",
    "wss://player.test/",
    "http://store.test/",
    "wss://store.test/",
    "wss://both.site.test/",
    "http://[2001:db8:1:2::7]/",
    "http://[64:ff9b::192.168.1.1]/",
    "http://198.18.0.1/",
  ])
    expect([url, await refused(url)]).toEqual([url, true]);
  for (const url of [
    "http://203.0.113.5/",
    "http://172.32.0.1/",
    "http://[2001:db8::9]/",
    "http://cdn.test/",
    "https://cdn.test/",
    "wss://cdn.test/",
  ])
    expect([url, await refused(url)]).toEqual([url, false]);
});

it("a device's own page, opened by number or by name, reaches itself and the devices beside it", async () => {
  const { guard, from, opens, refusesAnswer } = home();
  for (const [device, ip] of [
    ["http://192.168.1.1", "192.168.1.1"],
    ["http://localhost:3000", "127.0.0.1"],
    ["http://player.test", "fd12::7"],
    ["http://[2001:db8:1:2::7]", "2001:db8:1:2::7"],
  ] as const) {
    expect(await opens(`${device}/`, ip, "http://site.test")).toBe(true);
    const style = from(device, "http://router.test/style.css", "stylesheet");
    expect(await guard.refusesRequest(style)).toBe(false);
    expect(await refusesAnswer({ ...style, ip: "192.168.1.1" })).toBe(false);
  }
});

it("a device with a private and a public address opens, gets its own files and its socket, whichever of the two answers; a site gets nothing from either", async () => {
  const { guard, from, opens, refusesAnswer } = home();
  for (const ip of ["2001:db8:1:2::7", "192.168.1.7", "2001:db8:1:2::7"]) {
    expect(await opens("http://store.test/", ip)).toBe(true);
    const style = from("http://store.test", "http://store.test/style.css", "stylesheet");
    expect(await guard.refusesRequest(style)).toBe(false);
    expect(await refusesAnswer({ ...style, ip })).toBe(false);
    const socket = from("http://store.test", "ws://store.test/", "webSocket");
    expect(await guard.refusesRequest(socket)).toBe(false);
    const asked = from("https://site.test", "https://store.test/");
    expect(await refusesAnswer({ ...asked, ip })).toBe(true);
  }
});

it("an origin keeps the side that first answered for it: an answer from the other is refused, to a page's request and to the window's own page", async () => {
  const { guard, names, from, opens, refusesAnswer } = home();
  expect(await opens("http://site.test/", "203.0.113.5")).toBe(true);
  names.set("site.test", ["127.0.0.1"]);
  const again = from("http://site.test", "https://site.test/secrets");
  expect(await refusesAnswer({ ...again, ip: "127.0.0.1" })).toBe(true);
  expect(await opens("http://site.test/admin", "127.0.0.1", "http://site.test")).toBe(false);
  expect(await guard.refusesRequest(from("http://site.test", "http://192.168.1.1/"))).toBe(true);
  // The other way round: a device first, then a public address.
  expect(await opens("http://x.site.test/", "192.168.1.1", "http://site.test")).toBe(true);
  expect(await opens("http://x.site.test/", "203.0.113.5", "http://site.test")).toBe(false);
});

// Its page may come from the cache or a service worker, with no answer to tell
// its side, or through a proxy, whose address says nothing of it.
it("a page no local address answered for is a site's, whatever its name leads to now", async () => {
  const { guard, names, route, shown, from, opens } = home({ direct: false });
  expect(await opens("http://site.test/", "127.0.0.1")).toBe(true);
  route.direct = true;
  names.set("site.test", ["127.0.0.1"]);
  shown.origins.add("http://site.test");
  expect(await opens("http://site.test/admin", "127.0.0.1", "http://site.test")).toBe(false);
  for (const asker of ["http://site.test", "null"])
    expect(await guard.refusesRequest(from(asker, "http://192.168.1.1/"))).toBe(true);
});

// `198.18.0.0/15` and `fc00::/18`, as sing-box 1.8's documentation sets them,
// and `fdfe:dcba:9876::1/64`, as mihomo's does.
it("with a VPN app that makes up an address for every name, a site's page gets its files, whichever of the made-up ranges answers", async () => {
  const { guard, names, from, opens, refusesAnswer } = home();
  names.set("cdn.test", ["198.18.0.9", "fc00::9", "fdfe:dcba:9876::9"]);
  expect(await opens("http://site.test/", "198.18.0.5")).toBe(true);
  for (const ip of ["fc00::9", "fdfe:dcba:9876::9", "198.18.0.9"]) {
    const file = from("http://site.test", "http://cdn.test/app.js", "script");
    expect(await guard.refusesRequest(file)).toBe(false);
    expect(await refusesAnswer({ ...file, ip })).toBe(false);
  }
});

it("a name that doesn't resolve holds a request two seconds at most, and a request over https isn't held for a look-up at all; a socket, whose answer tells no address, and an http request that writes are then refused", async () => {
  const { guard, asked, from } = home();
  const said: Record<string, boolean> = {};
  for (const url of ["http://gone.test/", "wss://gone.test/"])
    void guard
      .refusesRequest(from("http://site.test", url))
      .then((refused) => (said[url] = refused));
  await vi.advanceTimersByTimeAsync(1_999);
  expect(said).toEqual({});
  await vi.advanceTimersByTimeAsync(1);
  expect(said).toEqual({ "http://gone.test/": false, "wss://gone.test/": true });
  const writes = guard.refusesRequest(from("http://site.test", "http://gone.test/", "xhr", "POST"));
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await writes).toBe(true);
  expect(await guard.refusesRequest(from("https://site.test", "https://gone.test/"))).toBe(false);
  expect(asked).toEqual(["gone.test"]);
});

// A proxy on this computer, as a VPN app's: every answer comes from it.
it("behind a proxy, a site's own requests go on though the proxy's address is local, no name is looked up from here, and a local address is still refused", async () => {
  const { guard, asked, from, refusesAnswer } = home({ direct: false });
  const own = from("http://site.test", "http://site.test/app.js", "script");
  expect(await guard.refusesRequest(own)).toBe(false);
  expect(await refusesAnswer({ ...own, ip: "127.0.0.1" })).toBe(false);
  expect(asked).toEqual([]);
  expect(await guard.refusesRequest(from("http://site.test", "http://127.0.0.1/"))).toBe(true);
});

// As Chromium marks a page that speculation rules load before any click.
it("a page a site has loaded ahead is told from the window's own page and from a file fetched ahead", () => {
  const page = { resourceType: "mainFrame", requestHeaders: {} };
  expect(loadedAhead(page)).toBe(false);
  for (const purpose of ["prefetch", "prefetch;prerender"]) {
    const requestHeaders = { "Sec-Purpose": purpose };
    expect(loadedAhead({ ...page, requestHeaders })).toBe(true);
    expect(loadedAhead({ resourceType: "other", requestHeaders })).toBe(false);
  }
});

// A page kept from another network, or from an earlier run, whose name leads
// to a device now: shown again, it would be the device's own to the guard.
it("a name turns local only once what was kept of it is dropped, none of its pages is open and no other window loads one, and its page is then asked for once more, since the first answer may be the kept one", async () => {
  const { guard, shown, dropped, from } = home();
  const page = { ...from(undefined, "http://router.test/", "mainFrame"), ip: "192.168.1.1" };
  shown.origins.add("http://router.test");
  expect(await guard.checkAnswer(page)).toBe("refused");
  shown.origins.clear();
  shown.loading = true;
  expect(await guard.checkAnswer(page)).toBe("refused");
  shown.loading = false;
  dropped.length = 0;
  expect(await guard.checkAnswer(page)).toBe("again");
  expect(dropped).toEqual(["http://router.test"]);
  expect(await guard.checkAnswer(page)).toBe("passes");
});

// As a router's page that Chromium kept from earlier in the run, or one a home
// server's service worker answers.
it("a device's page from the cache can ask for nothing, but what was kept of it is dropped then, so its next opening reaches the device; till one does, a site's request that writes is still looked up", async () => {
  const { guard, shown, dropped, from, opens } = home();
  const own = from("http://router.test", "http://router.test/style.css", "stylesheet");
  shown.origins.add("http://router.test");
  for (const _again of [1, 2]) expect(await guard.refusesRequest(own)).toBe(true);
  expect(dropped).toEqual(["http://router.test"]);
  const worker = from("https://router.test", "https://router.test/state");
  expect(await guard.refusesRequest(worker)).toBe(false);
  expect(await guard.checkAnswer({ ...worker, ip: "192.168.1.1" })).toBe("refused");
  expect(dropped).toEqual(["http://router.test", "https://router.test"]);
  const writes = from("https://site.test", "https://router.test/reboot", "xhr", "POST");
  expect(await guard.refusesRequest(writes)).toBe(true);
  shown.origins.clear();
  expect(await opens("http://router.test/", "192.168.1.1")).toBe(true);
  expect(await guard.refusesRequest(own)).toBe(false);
});

// By a proxy's address on this computer, Chromium would take each for a page of
// this computer's, whose WebRTC may reach it.
it("a page whose answer tells no address of its server, as through a proxy, from the cache or by a VPN app's made-up one, passes as a site's, unless a device answered for its name", async () => {
  const { guard, route, from } = home({ direct: false });
  const page = (url: string, ip?: string) =>
    guard.checkAnswer({
      ...from(undefined, url, "mainFrame"),
      ...(ip === undefined ? {} : { ip }),
    });
  for (const url of ["http://site.test/", "https://site.test/", "http://203.0.113.5/"]) {
    expect([url, await page(url, "127.0.0.1")]).toEqual([url, "as a site's"]);
    expect([url, await page(url)]).toEqual([url, "as a site's"]);
  }
  expect(await page("http://localhost:3000/", "127.0.0.1")).toBe("passes");
  // A proxy with a public address tells nothing of a name either.
  expect(await page("http://router.test/", "203.0.113.9")).toBe("as a site's");
  route.direct = true;
  expect(await page("http://router.test/", "192.168.1.1")).toBe("again");
  expect(await page("http://router.test/")).toBe("passes");
  expect(await page("http://site.test/", "fc00::9")).toBe("as a site's");
});

it("a site's request over https that does more than read isn't sent to a name that leads to a local address; one to a public name goes, and no name is looked up for it once it has answered", async () => {
  const { guard, asked, from } = home();
  const posts = (url: string) =>
    guard.refusesRequest(from("https://site.test", url, "xhr", "POST"));
  expect(await posts("https://router.test/reboot")).toBe(true);
  expect(await Promise.all([posts("https://cdn.test/a"), posts("https://cdn.test/b")])).toEqual([
    false,
    false,
  ]);
  expect(asked).toEqual(["router.test", "cdn.test"]);
  await guard.checkAnswer({
    ...from("https://site.test", "https://cdn.test/a"),
    ip: "2001:db8::9",
  });
  expect(await posts("https://cdn.test/c")).toBe(false);
  expect(asked).toEqual(["router.test", "cdn.test"]);
});

// Behind a proxy no look-up tells a name's side (ADR 0011).
it("a name only a home or a company network answers for is refused to a site's page, behind a proxy too, and not to such a network's own page or to the person", async () => {
  const { guard, asked, from, opens } = home({ direct: false });
  for (const host of [
    "router",
    "nas.local",
    "nas.lan",
    "box.home.arpa",
    "wiki.corp",
    "db.internal.",
  ])
    for (const url of [`http://${host}/`, `https://${host}/`, `wss://${host}/`]) {
      expect([url, await guard.refusesRequest(from("https://site.test", url))]).toEqual([
        url,
        true,
      ]);
      expect(await guard.refusesRequest(from("null", url))).toBe(true);
      expect([url, await guard.refusesRequest(from("http://intranet", url))]).toEqual([url, false]);
    }
  expect(await opens("http://nas.lan/", "10.0.0.8")).toBe(true);
  expect(await guard.refusesRequest(from("https://site.test", "https://local.site.test/"))).toBe(
    false,
  );
  expect(asked).toEqual([]);
});

it("after this computer's addresses changed, a window's next page tells its name's side anew, either way, but not while a page of that name is open", async () => {
  const { own, shown, dropped, opens } = home();
  expect(await opens("http://store.test/", "203.0.113.5")).toBe(true);
  expect(await opens("http://store.test/", "192.168.1.7")).toBe(false);
  own.addresses = ["127.0.0.1", "192.168.1.21"];
  await vi.advanceTimersByTimeAsync(2_000);
  shown.origins.add("http://store.test");
  expect(await opens("http://store.test/", "192.168.1.7")).toBe(false);
  shown.origins.clear();
  dropped.length = 0;
  expect(await opens("http://store.test/", "192.168.1.7")).toBe(true);
  expect(dropped).toEqual(["http://store.test"]);
  expect(await opens("http://store.test/", "203.0.113.5")).toBe(false);
  own.addresses = ["127.0.0.1", "10.0.0.4"];
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await opens("http://store.test/", "203.0.113.5")).toBe(true);
});

it("a guard that forgot learns a name's side anew, and reads this computer's addresses though one of them makes no sense", async () => {
  const { guard, own, opens } = home();
  own.addresses = ["203.0.113.77", "not an address"];
  expect(await opens("http://store.test/", "203.0.113.5")).toBe(true);
  guard.forget();
  expect(await opens("http://store.test/", "203.0.113.77")).toBe(true);
  expect(await opens("http://store.test/", "203.0.113.5")).toBe(false);
});

it("what was kept of a name a device answered for is dropped as the next run starts, and nothing is asked of that name before, nor after a drop that failed; a name a site answered for or the browsing data's clear took is kept for no run", async () => {
  const first = home();
  expect(await first.opens("http://store.test/", "192.168.1.7")).toBe(true);
  expect(await first.opens("http://site.test/", "203.0.113.5")).toBe(true);
  const last = { led: first.led.now };
  expect(last.led).toEqual(["http://store.test"]);
  first.guard.forget();
  expect(first.led.now).toEqual([]);

  let end = () => {};
  const next = home({ ...last, drops: new Promise<void>((done) => (end = done)) });
  expect(next.dropped).toEqual(last.led);
  const goes: Array<boolean> = [];
  const page = next.from("http://site.test", "http://store.test/", "mainFrame");
  const asked = next.guard.refusesRequest(page).then((refused) => goes.push(!refused));
  void next.guard.ready.then(() => goes.push(true));
  await vi.advanceTimersByTimeAsync(60_000);
  expect([goes, next.led.now]).toEqual([[], last.led]);
  end();
  await Promise.all([asked, next.guard.ready]);
  expect([goes, next.led.now]).toEqual([[true, true], []]);

  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = home({ ...last, drops: Promise.reject(new Error("busy")) });
  await failing.guard.ready;
  expect(await failing.guard.refusesRequest(page)).toBe(true);
  expect(failing.led.now).toEqual(last.led);
  said.mockRestore();
});

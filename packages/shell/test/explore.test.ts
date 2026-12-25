// What Explore hands the core and reads back: its jar as Sign-ins reads
// cookies, the cookies a push's report has it remove, how far apart
// its pushes go, when a sign-in it was opened for ends, the user agent
// sites see, the route its requests take, what its menu offers on a link,
// what becomes of a download a page starts, what a page that didn't open tells the user, and
// where the layer of toasts over its page lies.  Every fixture is
// hand-written: cookies after Electron's `Cookie`, reports and records
// after the contract's schemas, which decode them.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Result } from "effect";
import { describe, expect, it, vi } from "vitest";
import { WriteReport } from "@arroxy/contract/calls";
import { decodeRequest, read } from "@arroxy/contract/decode";
import { SignInRecord } from "@arroxy/contract/records";
import { partitionedIn, partitionedReader } from "../src/partitionedCookies.ts";
import { lowEntropyHints, stockUserAgent, withHints } from "../src/chromiumLook.ts";
import {
  cookiesToClear,
  cookiesToTake,
  settingsToTake,
  linkMenu,
  listedCookies,
  loadProblem,
  pageDownload,
  proxyOf,
  pushCall,
  pushedCookies,
  removals,
  removalsForHosts,
  layerBounds,
  signedInHere,
  spaced,
  withoutPartitioned,
} from "../src/exploreRules.ts";

// The cookie databases Chromium holds locked, as it does on Windows from a
// session's first cookie access until the app exits: copying one fails as
// it does there.
const locked = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    copyFileSync: (from: fs.PathLike, to: fs.PathLike, mode?: number) => {
      if (locked.has(String(from)))
        throw Object.assign(new Error(`EBUSY: resource busy or locked, copyfile '${from}'`), {
          code: "EBUSY",
        });
      fs.copyFileSync(from, to, mode);
    },
  };
});

const now = Date.parse("2026-11-12T12:00:00Z");
// Where a cookie database's copy lies while it is read.
const scratch = path.join(os.tmpdir(), `arroxy-cookies-copy-test-${process.pid}`);

describe("Explore's jar, pushed to every sign-in", () => {
  it("goes to the set of every sign-in as an edit the core takes, as Explore's source, with its user agent", () => {
    const jar = [
      {
        name: "SID",
        value: "a",
        domain: ".youtube.com",
        path: "/",
        expirationDate: now / 1000 + 60,
      },
    ];
    // The front's own check of every request.
    const call = decodeRequest("edit", pushCall(pushedCookies(jar, now), "UA"));
    expect(Result.isSuccess(call)).toBe(true);
    const item = (call as { readonly success: { readonly batch: ReadonlyArray<unknown> } }).success
      .batch[0] as { readonly ref: unknown; readonly patch: { readonly push: unknown } };
    expect(item.ref).toEqual({ _tag: "signin", where: {} });
    expect(item.patch.push).toMatchObject({ source: "explore", userAgent: "UA" });
  });
});

describe("clearing a site the core signed out", () => {
  const skip = (
    site: string,
    cookies: ReadonlyArray<{ name: string; domain: string; path: string }>,
  ) => ({
    code: "cleared_here",
    message: `Signed out of ${site} in Arroxy: Explore clears its cookies`,
    params: { site, cookies },
    count: 1,
    of: { _tag: "signin", site },
  });
  const report = (skipped: ReadonlyArray<unknown>) =>
    read(WriteReport, {
      dryRun: false,
      notices: [],
      results: [
        {
          ref: { _tag: "signin", where: {} },
          outcome: "changed",
          changed: [],
          notices: [],
          skipped,
          reach: {
            tasks: { count: 0, of: { _tag: "task" } },
            adds: { count: 0, of: { _tag: "add" } },
          },
        },
      ],
    });

  it("removes the cookies each cleared_here skip names, by name at their domain and path", () => {
    const r = report([
      skip("youtube", [
        { name: "SID", domain: ".youtube.com", path: "/" },
        { name: "PREF", domain: "m.youtube.com", path: "/feed" },
      ]),
      skip("vimeo", [{ name: "vuid", domain: "vimeo.com", path: "/" }]),
    ]);
    expect(cookiesToClear(r)).toEqual([
      { url: "https://youtube.com/", name: "SID" },
      { url: "https://m.youtube.com/feed", name: "PREF" },
      { url: "https://vimeo.com/", name: "vuid" },
    ]);
  });
});

describe("sign-in records Explore follows", () => {
  const record = (over: Record<string, unknown>) =>
    read(SignInRecord, {
      _tag: "signin",
      ref: { _tag: "signin", site: "youtube" },
      revision: "r1",
      message: "YouTube",
      notices: [],
      actions: [],
      spec: {},
      hosts: ["youtube.com"],
      state: "none",
      modes: ["explore", "off"],
      ...over,
    });

  it("ends a sign-in only once Explore signed the site in after it began", () => {
    const since = now;
    const later = "2026-11-12T12:00:05Z";
    const signed = { state: "signed_in", source: "explore", changed: later };
    expect(signedInHere(record(signed), since)).toBe(true);
    // Signed in already when Sign in with another account opened it.
    expect(signedInHere(record({ ...signed, changed: "2026-11-12T11:00:00Z" }), since)).toBe(false);
    // Another source signed it in, not the page the user is on.
    expect(signedInHere(record({ ...signed, source: "browser" }), since)).toBe(false);
    expect(signedInHere(record({ ...signed, state: "expired" }), since)).toBe(false);
    // Cookies the site's page left before the person signed in.
    expect(signedInHere(record({ ...signed, maybeVisit: true }), since)).toBe(false);
  });
});

describe("pushes, spaced out", () => {
  // A clock and timers the test moves by hand.
  const harness = () => {
    let gap = 60_000;
    let t = 0;
    let timers: Array<{ at: number; f: () => void }> = [];
    const runs: Array<number> = [];
    let finish: (() => void) | undefined;
    const p = spaced(
      () => {
        runs.push(t);
        return new Promise<void>((r) => (finish = r));
      },
      {
        settle: 2_000,
        gap: () => gap,
        clock: () => t,
        after: (ms, f) => {
          const timer = { at: t + ms, f };
          timers.push(timer);
          return () => (timers = timers.filter((x) => x !== timer));
        },
      },
    );
    const advance = (to: number) => {
      for (;;) {
        const due = timers.filter((x) => x.at <= to).sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        timers = timers.filter((x) => x !== due);
        t = due.at;
        due.f();
      }
      t = to;
    };
    // Ends the running push and lets its end reach the spacer.
    const done = async () => {
      finish?.();
      finish = undefined;
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    return { p, runs, advance, done, setGap: (g: number) => (gap = g) };
  };

  it("pushes once, 2 s after a burst of changes begins, then at most once a gap", async () => {
    const h = harness();
    h.p.change();
    h.advance(1_000);
    h.p.change();
    h.advance(1_999);
    expect(h.runs).toEqual([]);
    h.advance(2_000);
    expect(h.runs).toEqual([2_000]);
    await h.done();
    h.p.change();
    h.p.change();
    h.advance(61_999);
    expect(h.runs).toEqual([2_000]);
    h.advance(62_000);
    expect(h.runs).toEqual([2_000, 62_000]);
  });

  it("moves a pending push sooner when a sign-in begins", async () => {
    const h = harness();
    h.p.change();
    h.advance(2_000);
    await h.done();
    h.advance(3_000);
    h.p.change(); // due a gap after the last push
    h.advance(4_000);
    h.setGap(0);
    h.p.change();
    h.advance(6_000);
    expect(h.runs).toEqual([2_000, 6_000]);
  });

  it("pushes now at once, or right after a push already going, and settles once that push ends", async () => {
    const h = harness();
    let settled = 0;
    void h.p.now().then(() => settled++);
    h.advance(0);
    expect(h.runs).toEqual([0]);
    // A change then a now, both during the push: the now wins, past the gap.
    h.p.change();
    void h.p.now().then(() => settled++);
    await h.done();
    expect(settled).toBe(1);
    h.advance(0);
    expect(h.runs).toEqual([0, 0]);
    await h.done();
    expect(settled).toBe(2);
  });
});

// Captured 2026-11-16 in a macOS 27 arm64 VM: what Chrome for Testing
// 156.0.8078.80 sends as its user agent and hints (`--headless=new`, a
// page logging each request's headers). The other systems' user agents are
// Chromium's frozen ones (chromium.org/updates/ua-reduction).
it("browses as Chromium's reduced user agent on each system", () => {
  expect(stockUserAgent(156, "darwin")).toBe(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
  );
  expect(stockUserAgent(156, "win32")).toBe(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
  );
  expect(stockUserAgent(156, "linux")).toBe(
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
  );
});

it.each([
  { name: "a page over HTTPS", url: "https://example.com/", type: "mainFrame", hints: true },
  { name: "a frame over HTTPS", url: "https://example.com/f", type: "subFrame", hints: true },
  {
    name: "a page on this computer",
    url: "http://localhost:8080/",
    type: "mainFrame",
    hints: true,
  },
  {
    name: "a page on a loopback address",
    url: "http://127.0.0.2/",
    type: "mainFrame",
    hints: true,
  },
  { name: "a page over plain HTTP", url: "http://example.com/", type: "mainFrame", hints: false },
  { name: "an image over HTTPS", url: "https://example.com/a.png", type: "image", hints: false },
])("sends Chromium's hints on $name: $hints", ({ url, type, hints }) => {
  const sent = withHints(
    { url, resourceType: type, requestHeaders: { Accept: "*/*" } },
    lowEntropyHints(156, "darwin"),
  );
  expect("sec-ch-ua" in sent).toBe(hints);
  expect(sent.Accept).toBe("*/*");
});

it.each([
  { name: "direct", route: { _tag: "direct" }, is: { mode: "direct" } },
  { name: "unset", route: undefined, is: { mode: "direct" } },
  {
    name: "an HTTP proxy with an account",
    route: { _tag: "proxy", url: "http://m%C3%A9:p%40ss@10.0.0.2:3128" },
    is: {
      mode: "fixed_servers",
      proxyRules: "http://10.0.0.2:3128",
      username: "mé",
      password: "p@ss",
    },
  },
  {
    name: "SOCKS5 resolving names at the proxy",
    route: { _tag: "proxy", url: "socks5h://127.0.0.1:1080" },
    is: { mode: "fixed_servers", proxyRules: "socks5://127.0.0.1:1080" },
  },
  {
    name: "an HTTP proxy typed with no scheme, as the core reads it",
    route: { _tag: "proxy", url: "localhost:3128" },
    is: { mode: "fixed_servers", proxyRules: "http://localhost:3128" },
  },
  {
    name: "SOCKS typed as socks://",
    route: { _tag: "proxy", url: "socks://127.0.0.1:1080" },
    is: { mode: "fixed_servers", proxyRules: "socks5://127.0.0.1:1080" },
  },
  {
    name: "blocked: SOCKS4, which no request of the core's can go out on",
    route: { _tag: "proxy", url: "socks4://127.0.0.1:1080" },
    is: { mode: "blocked", reason: "proxy_unreadable" },
  },
  {
    name: "blocked: a SOCKS proxy with an account Chromium can't sign in to",
    route: { _tag: "proxy", url: "socks5://me:pw@127.0.0.1:1080" },
    is: { mode: "blocked", reason: "proxy_socks_account" },
  },
  {
    name: "blocked: a proxy it can't read",
    route: { _tag: "proxy", url: "not a link" },
    is: { mode: "blocked", reason: "proxy_unreadable" },
  },
  {
    name: "blocked: a route it doesn't know",
    route: { _tag: "tor" },
    is: { mode: "blocked", reason: "proxy_unreadable" },
  },
  {
    name: "this computer's, through its proxy",
    route: { _tag: "system" },
    computer: { _tag: "proxy", url: "http://127.0.0.1:7890" },
    is: { mode: "system" },
  },
  {
    name: "this computer's, before the core said how it goes out",
    route: { _tag: "system" },
    is: { mode: "system" },
  },
  {
    name: "direct where the computer's proxy is a script, as the core goes",
    route: { _tag: "system" },
    computer: { _tag: "script" },
    is: { mode: "direct" },
  },
])(
  "Explore's requests take the core's route, never direct in its place: $name",
  ({ route, computer, is }: { route: unknown; computer?: unknown; is: unknown }) => {
    expect(proxyOf(route, computer)).toEqual(is);
  },
);

describe("a download in Explore", () => {
  const url = "https://files.example/get?id=7";
  const page = "https://files.example/releases";

  it("a page's own download of a web link goes to the core as an add of that link with the page it was on, which the front takes", () => {
    const d = pageDownload(url, false, page);
    expect(d).toEqual({
      _tag: "add",
      call: { _tag: "add", inputs: [{ _tag: "link", url, page }] },
    });
    // The tray sends the call's payload, its `_tag` aside, as `add`.
    const { _tag, ...payload } = (d as { readonly call: { readonly _tag: string } }).call;
    expect(Result.isSuccess(decodeRequest("add", payload))).toBe(true);
  });
});

describe("the menu on a link", () => {
  const labels = (seen: Parameters<typeof linkMenu>[0]) =>
    linkMenu(seen).map((e) => (e._tag === "separator" ? "—" : e.label));

  it("offers the core's adds for the link in the catalog's words and the core's order, each sending its own call, then Copy Link", () => {
    // Hand-written after the adds the core offers a video in a list (core tasks.ts, `downloadsOf`).
    const call = (choices: object) => ({ _tag: "add", inputs: [], choices });
    const actions = [
      { code: "download_item", message: "the core's words", call: call({ itemOrList: "item" }) },
      {
        code: "download_list",
        message: "the core's words",
        params: { kind: "mix" },
        call: call({ itemOrList: "list" }),
      },
    ];
    const menu = linkMenu({ actions });
    expect(labels({ actions })).toEqual([
      "Download this item",
      "Download the Mix",
      "How many to download",
      "—",
      "Copy Link",
    ]);
    expect(menu.slice(0, 2)).toEqual([
      { _tag: "add", label: "Download this item", call: actions[0]!.call },
      { _tag: "add", label: "Download the Mix", call: actions[1]!.call },
    ]);
  });

  it("offers under Download each profile shown, the link's own marked, and under a list's add its first entries alone, each the core's add with that one change", () => {
    const call = (choices: object) => ({ _tag: "add", inputs: [], choices });
    const profiles = {
      groups: [
        [
          { key: "builtin.best", label: "Best quality" },
          { key: "builtin.1080p", label: "1080p video" },
        ],
        [{ key: "mine", label: "R&B" }],
      ],
      current: "builtin.1080p",
    };
    const menuOf = (names: string, codes: ReadonlyArray<string>, verdict?: string) => {
      const actions = codes.map((code) => ({
        code,
        message: "",
        params: { kind: "playlist" },
        call: call({ from: code }),
      }));
      const menu = linkMenu(
        { names, actions, ...(verdict === undefined ? {} : { verdict: { _tag: verdict } }) },
        profiles,
      );
      const under = (label: string) =>
        menu.flatMap((e) => (e._tag === "menu" && e.label === label ? e.of : []));
      return {
        labels: menu.map((e) => (e._tag === "separator" ? "—" : e.label)),
        profiles: under("Download with"),
        firsts: under("How many to download"),
      };
    };
    const video = menuOf("both", ["download_item", "download_list", "download_ask"]);
    expect(video.labels).toEqual([
      "Download this item",
      "Download with",
      "Download the playlist",
      "How many to download",
      "Choose, then download",
      "—",
      "Copy Link",
    ]);
    const add = (profile: string) => ({ ...call({ from: "download_item" }), profile });
    expect(video.profiles).toEqual([
      { _tag: "profile", label: "Best quality", current: false, call: add("builtin.best") },
      { _tag: "profile", label: "1080p video", current: true, call: add("builtin.1080p") },
      { _tag: "separator" },
      { _tag: "profile", label: "R&B", current: false, call: add("mine") },
    ]);
    expect(video.firsts[0]).toEqual({
      _tag: "add",
      label: "First 50",
      call: call({ from: "download_list", howMany: 50 }),
    });
    // A list alone has both under its one Download; an item no How many.
    expect(menuOf("list", ["download"]).labels.slice(0, 3)).toEqual([
      "Download",
      "Download with",
      "How many to download",
    ]);
    expect(menuOf("item", ["download"]).firsts).toEqual([]);
    // What you have is made again, as Explore's Download makes it; what is
    // still downloading is never made twice.
    for (const [verdict, from] of [
      ["had", "download_again"],
      ["in_downloads", "download"],
    ] as const)
      expect(menuOf("item", ["download", "download_again"], verdict).profiles[0]).toMatchObject({
        call: { choices: { from }, profile: "builtin.best" },
      });
  });

  it("says Arroxy can't download a link the core offers no adds for, and still copies it", () => {
    expect(labels({ actions: [] })).toEqual([
      "Arroxy can't download from this link",
      "—",
      "Copy Link",
    ]);
  });
});

// Chromium's codes from net/base/net_error_list.h.
describe("a page that didn't open", () => {
  it.each([
    ["no internet, with Reload", -106, { code: "offline", fix: "reload" }],
    ["no such site, which Reload can't fix", -105, { code: "no_site" }],
    ["no such site when the name lookup failed", -137, { code: "no_site" }],
    ["a refused certificate, which Reload can't fix", -202, { code: "certificate" }],
    ["any other failure, with Reload", -102, { code: "load_failed", fix: "reload" }],
  ])("says %s", (_, code, problem) => {
    expect(loadProblem(code)).toEqual(problem);
  });
});

describe("Explore's cookie list", () => {
  it("lists each cookie that has a domain by name, domain and path, with its expiry, and never its value", () => {
    const listed = listedCookies([
      {
        name: "SID",
        value: "secret",
        domain: ".bank.example.com",
        path: "/app",
        secure: true,
        httpOnly: true,
        expirationDate: now / 1000 + 3600,
      },
      { name: "t", value: "secret2", domain: "a.com", session: true },
      { name: "nodomain", value: "x" },
    ]);
    expect(listed).toEqual([
      {
        name: "SID",
        domain: ".bank.example.com",
        path: "/app",
        secure: true,
        httpOnly: true,
        expires: "2026-11-12T13:00:00.000Z",
      },
      { name: "t", domain: "a.com", path: "/", secure: false, httpOnly: false },
    ]);
    expect(JSON.stringify(listed)).not.toContain("secret");
  });

  it("removes only the cookies the jar holds, each by its own domain, path and scheme", () => {
    const jar = [
      { name: "SID", value: "v", domain: ".a.com", path: "/", secure: true },
      { name: "SID", value: "v", domain: ".b.com", path: "/" },
    ];
    expect(
      removals(jar, [
        { name: "SID", domain: ".b.com", path: "/" },
        { name: "SID", domain: ".a.com", path: "/x" },
        { name: "gone", domain: ".a.com", path: "/" },
      ]),
    ).toEqual([{ url: "http://b.com/", name: "SID" }]);
  });

  it("removes every cookie of a host's account as the core counts them, a subdomain's or a parent's included, and no other site's, not even one that ends alike", () => {
    const jar = [
      { name: "SID", value: "v", domain: ".google.com", path: "/", secure: true },
      { name: "SAPISID", value: "v", domain: "accounts.google.com", path: "/", secure: true },
      { name: "HSID", value: "v", domain: "accounts.google.com", path: "/a" },
      { name: "LOGIN_INFO", value: "v", domain: ".youtube.com", path: "/", secure: true },
      { name: "session", value: "v", domain: ".example.org", path: "/" },
      { name: "SID", value: "v", domain: ".notgoogle.com", path: "/" },
      { name: "SID", value: "v", domain: ".other.org", path: "/" },
      { name: "nodomain", value: "x" },
    ];
    expect(removalsForHosts(jar, ["youtube.com", "google.com", "www.example.org"])).toEqual([
      { url: "https://google.com/", name: "SID" },
      { url: "https://accounts.google.com/", name: "SAPISID" },
      { url: "http://accounts.google.com/a", name: "HSID" },
      { url: "https://youtube.com/", name: "LOGIN_INFO" },
      { url: "http://example.org/", name: "session" },
    ]);
    expect(removalsForHosts(jar, [])).toEqual([]);
  });
});

describe("Explore's partitioned cookies stay out of its push", () => {
  // The cookie database Electron 45.8.2 (Chromium 156) wrote for a session
  // with a first-party cookie (a.localhost), a third-party one, and a
  // partitioned one (b.localhost's, set in a frame of a.localhost), made by
  // fixtures/capture-cookies.cjs on 2026-12-25; re-made at each Electron upgrade.
  const captured = fileURLToPath(new URL("fixtures/chromium-cookies.sqlite", import.meta.url));
  const jarOf = (...rows: ReadonlyArray<readonly [string, string, string]>) =>
    rows.map(([domain, name, path]) => ({ name, value: "1", domain, path, hostOnly: true }));

  it("reads the cookies a Chromium database keeps for one top-level site, and no value", () => {
    expect(partitionedIn(captured, scratch)).toEqual([
      { host: "b.localhost", name: "partitioned", path: "/frame" },
    ]);
  });

  it("leaves a partitioned cookie out of the jar and every other in, an ordinary one of the same host, name and path keeping both", () => {
    const jar = jarOf(
      ["b.localhost", "partitioned", "/frame"],
      ["b.localhost", "third", "/frame"],
      ["a.localhost", "first", "/"],
    );
    expect(withoutPartitioned(jar, partitionedIn(captured, scratch)).map((c) => c.name)).toEqual([
      "third",
      "first",
    ]);
    // The same cookie also set unpartitioned: Electron lists the two alike.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cookies-test-"));
    try {
      const both = path.join(dir, "Cookies");
      fs.copyFileSync(captured, both);
      const db = new DatabaseSync(both);
      db.exec(
        `INSERT INTO cookies SELECT creation_utc + 1, host_key, '', name, value, encrypted_value,
           path, expires_utc, is_secure, is_httponly, last_access_utc, has_expires, is_persistent,
           priority, samesite, source_scheme, source_port, last_update_utc, source_type,
           has_cross_site_ancestor FROM cookies WHERE name = 'partitioned'`,
      );
      db.close();
      expect(partitionedIn(both, scratch)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("old Arroxy's Explore cookies, taken into this Explore's jar", () => {
  const cookie = (domain: string, name: string) => ({
    domain,
    name,
    value: "invented",
    hostOnly: !domain.startsWith("."),
    path: "/",
    secure: true,
    httpOnly: true,
    expirationDate: now / 1000 + 3600,
    sameSite: "lax" as const,
  });
  const taken = (...args: Parameters<typeof cookiesToTake>) =>
    cookiesToTake(...args).map((c) => `${c.domain ?? new URL(c.url).hostname} ${c.name}`);

  it("keep who gets them: a cookie for subdomains names its domain, a host-only one only its URL", () => {
    const { hostOnly: _, domain: __, ...rest } = cookie(".site.test", "a");
    expect(cookiesToTake([cookie(".site.test", "a"), cookie("site.test", "b")], [], [])).toEqual([
      { ...rest, url: "https://site.test/", domain: ".site.test" },
      { ...rest, name: "b", url: "https://site.test/" },
    ]);
  });

  it("never join an account signed in here, on any of its hosts, nor replace a cookie a site set here", () => {
    const old = [
      cookie(".youtube.com", "SID"),
      cookie("accounts.google.com", "LSID"),
      cookie(".notgoogle.com", "SID"),
      cookie(".site.test", "seen"),
      cookie(".site.test", "session"),
    ];
    const jar = [{ ...cookie(".site.test", "seen"), value: "newer" }];
    expect(taken(old, jar, ["youtube.com", "google.com"])).toEqual([
      ".notgoogle.com SID",
      ".site.test session",
    ]);
  });
});

describe("how old Arroxy's Explore was set up, taken here", () => {
  const old = { adBlock: true, zoom: 1.2, lastPage: "https://www.youtube.com/" } as const;

  it("comes over with the nearest size Explore has", () => {
    expect(settingsToTake(old, {})).toEqual({
      adBlock: true,
      pageZoom: 125,
      url: "https://www.youtube.com/",
    });
    expect(settingsToTake({ zoom: 5 }, {})).toEqual({ pageZoom: 200 });
  });

  it("never replaces what was set here, an ad blocker turned off included", () => {
    expect(
      settingsToTake(old, { adBlock: false, pageZoom: 100, url: "https://site.test/" }),
    ).toEqual({});
  });
});

describe("the layer of toasts over Explore's page", () => {
  // A window 1100×760 whose toasts sit 16 px in from a 256 px sidebar, 16 px
  // from its foot, the layer's room around them included.
  const stack = { x: 256, y: 0, width: 388, height: 760 };
  const window = { width: 1100, height: 760 };

  it("lies on the stack's foot as tall as its toasts, so the page beside and above it keeps its clicks", () => {
    expect(layerBounds(stack, 120, 1, window)).toEqual({ x: 256, y: 640, width: 388, height: 120 });
  });

  it("scales with the window's zoom, as the page's place does", () => {
    expect(layerBounds(stack, 120, 1.25, { width: 1375, height: 950 })).toEqual({
      x: 320,
      y: 800,
      width: 485,
      height: 150,
    });
  });

  it("is never taller than the stack's box, nor outside the window", () => {
    expect(layerBounds(stack, 5000, 1, window)).toEqual({ x: 256, y: 0, width: 388, height: 760 });
    expect(layerBounds({ x: 900, y: 0, width: 388, height: 760 }, 100, 1, window)).toEqual({
      x: 900,
      y: 660,
      width: 200,
      height: 100,
    });
  });

  it("is nothing where none of it would show", () => {
    expect(layerBounds(stack, 0, 1, window)).toBeUndefined();
    expect(layerBounds({ x: 1200, y: 0, width: 388, height: 760 }, 100, 1, window)).toBeUndefined();
  });
});

describe("Explore reads its partitioned cookies live, or as last read while Chromium holds them", () => {
  const k1 = { host: "b.localhost", name: "partitioned", path: "/frame" };
  const k2 = { host: "c.localhost", name: "chips", path: "/" };
  // A session's folder whose database (where `at` says Chromium keeps it)
  // holds a first-party cookie and k1, partitioned; `add` adds a
  // partitioned cookie, as Chromium does when a page sets one.
  const session = (
    at: "Cookies" | "Network/Cookies",
    run: (s: { folder: string; file: string; add: (k: typeof k1) => void }) => void,
  ) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-cookies-test-"));
    const file = path.join(folder, at);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const db = new DatabaseSync(file);
      db.exec(
        `CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, path TEXT);
         INSERT INTO cookies VALUES ('a.localhost', '', 'first', '/')`,
      );
      const add = (k: typeof k1) =>
        db
          .prepare("INSERT INTO cookies VALUES (?, 'http://localhost', ?, ?)")
          .run(k.host, k.name, k.path);
      add(k1);
      run({ folder, file, add });
      db.close();
    } finally {
      locked.clear();
      fs.rmSync(folder, { recursive: true, force: true });
    }
  };

  it("reads the database again at each read it can, and answers the last read while it is locked", () => {
    session("Network/Cookies", ({ folder, file, add }) => {
      const reader = partitionedReader(folder, scratch);
      add(k2);
      expect(reader.read()).toEqual([k1, k2]);
      locked.add(file);
      expect(reader.read()).toEqual([k1, k2]);
    });
  });

  it("answers the read made when it was made, for a database locked before any later read", () => {
    session("Cookies", ({ folder, file }) => {
      const reader = partitionedReader(folder, scratch);
      locked.add(file);
      expect(reader.read()).toEqual([k1]);
    });
  });

  it("passes as ordinary, while the database is locked, a cookie set since the last read under a partitioned one's name", () => {
    session("Network/Cookies", ({ folder, file }) => {
      const reader = partitionedReader(folder, scratch);
      reader.changed(k1);
      locked.add(file);
      expect(reader.read()).toEqual([]);
      // A read that gets through knows its kind again.
      locked.delete(file);
      expect(reader.read()).toEqual([k1]);
      locked.add(file);
      expect(reader.read()).toEqual([k1]);
    });
  });

  it("fails on a locked database it never read, and on one laid out otherwise after a good read, rather than pass every cookie as ordinary", () => {
    session("Network/Cookies", ({ folder, file }) => {
      locked.add(file);
      expect(() => partitionedReader(folder, scratch).read()).toThrow(/EBUSY/);
    });
    session("Network/Cookies", ({ folder, file }) => {
      const reader = partitionedReader(folder, scratch);
      const db = new DatabaseSync(file);
      db.exec("ALTER TABLE cookies DROP COLUMN top_frame_site_key");
      db.close();
      expect(() => reader.read()).toThrow(/top_frame_site_key/);
    });
  });
});

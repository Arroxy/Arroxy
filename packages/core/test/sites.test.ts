import type { Answer as Counted } from "../src/reports.ts";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import {
  classify as gallerydlSays,
  gallerydl,
  messageOf,
  postLinkOf,
} from "@arroxy/engine-gallerydl/gallerydl";
import { classify as ytdlpSays, ytdlp } from "@arroxy/engine-ytdlp/ytdlp";
import { refuses } from "@arroxy/manifest/manifest";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { tempFolder } from "@arroxy/dev/temp";
import type {
  Downloader,
  DownloaderReport as Report,
  Instance,
  Probe,
  ProbeReport,
} from "@arroxy/engine/downloader";
import type {
  DownloaderClass,
  DownloaderError,
  Entry,
  Fetched,
  Filter,
  Json,
  ListHeader,
  Probed as Learned,
  Range,
  Run,
  ToolRef,
  Walk,
} from "@arroxy/engine/values";
import { type Command, Spawner } from "@arroxy/engine/values";
import { DEADLINE, FAILED_FOR, IDLE, MARGIN } from "../src/minter.ts";
import type { Readied } from "../src/tools.ts";
import { SpawnScope } from "../src/spawner.ts";
import firefoxRequests from "./captured/firefox-requests.json" with { type: "json" };
import { HttpClientRequest } from "effect/http";
import { socksProxy } from "./socks.ts";
import { testOrders } from "./testOrders.ts";
import { fixture } from "@arroxy/engine-fixture/fixture";
import * as fixtureSite from "@arroxy/fixture-site/site";
import { expect, it } from "@effect/vitest";
import {
  type Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Queue,
  Result,
  Sink,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { settingFields } from "@arroxy/contract/values";
import { openDatabase } from "../src/db.ts";
import { type Host, type HostSettings, makeHost, slotKey } from "../src/host.ts";
import { decodeStrict } from "@arroxy/contract/decode";
import { Hold as ContractHold } from "@arroxy/contract/outcomes";
import { holdView } from "../src/hold-view.ts";
import type { Hold, StepRef } from "../src/model.ts";
import type { Gentle, Route } from "../src/settings.ts";
import { now, rfc3339 } from "../src/time.ts";
import type { ItemKey } from "../src/library.ts";
import { makeHub } from "../src/hub.ts";
import {
  type BrowserSetting,
  type Cookie,
  cookiesTxt,
  makeSignIns,
  type Mode,
} from "../src/signins.ts";
import { makeFiles } from "../src/files.ts";
import { flatpakOf } from "@arroxy/os/flatpak";
import {
  type FetchData,
  guardedLookup,
  browserReader,
  inFlatpak,
  makeSites,
  type SitesSignIns,
  type Probed,
  type SiteEnded,
  type SitesWalk,
  type WalkRow,
  siteRules,
  type Tried,
} from "../src/sites.ts";
import { fixedMounts } from "./mounts.ts";
import { rules } from "./rules.ts";

// Sites on the test clock with one fake downloader, which claims
// example.org (a site with no rule of its own), YouTube and the fixture
// site.  Each attempt
// waits in a queue until the test ends it, with what it returns or the
// error it fails with; each end Sites reports lands in another queue.
// The test waits on those queues, never on time.  A probe's report is
// its `ProbeReport`, through which a test lists a list as a downloader would.
// `closed` completes as the attempt's scope closes, which ends every
// process a real downloader started in it.
interface Call {
  readonly call: "probe" | "fetch";
  readonly link: string;
  readonly run: Run;
  readonly route: Route;
  readonly range?: Range;
  readonly walk?: Walk;
  readonly own?: string;
  readonly report: Report;
  readonly end: Deferred.Deferred<unknown, DownloaderError>;
  readonly closed: Deferred.Deferred<void>;
}
const claimed = (link: string) => {
  const host = new URL(link).hostname.replace(/^www\./, "");
  return (
    [
      "example.org",
      "youtube.com",
      "music.youtube.com",
      "youtu.be",
      "fixture.test",
      "vimeo.com",
    ].includes(host) ||
    host === "soundcloud.com" ||
    host === "nebula.tv" ||
    host === "odysee.com" ||
    host.endsWith(".bandcamp.com")
  );
};
const fake = (calls: Queue.Queue<Call>): Downloader => ({
  id: "fake",
  claims: (link) => (claimed(link) ? "yes" : "no"),
  routes: ["direct", "http_proxy", "socks_proxy"],
  tools: { probe: [], fetch: [] },
  live: { rate: false, spacing: false },
  seeds: false,
  filtersAtSite: [],
  open: ({ route }) =>
    Effect.succeed<Instance>({
      probe: ({ link, walk, own, run, report }) =>
        Effect.gen(function* () {
          const end = yield* Deferred.make<unknown, DownloaderError>();
          const closed = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
          yield* Queue.offer(calls, {
            call: "probe",
            link,
            run,
            route,
            report,
            end,
            closed,
            ...(walk === undefined ? {} : { walk }),
            ...(own === undefined ? {} : { own }),
          });
          return (yield* Deferred.await(end)) as Probe;
        }),
      fetch: ({ run, range, report }) =>
        Effect.gen(function* () {
          const end = yield* Deferred.make<unknown, DownloaderError>();
          const closed = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
          yield* Queue.offer(calls, {
            call: "fetch",
            link: "",
            run,
            route,
            report,
            ...(range === undefined ? {} : { range }),
            end,
            closed,
          });
          return (yield* Deferred.await(end)) as ReadonlyArray<Fetched>;
        }),
    }),
});

const offerOf = (link: string): Learned["offer"] => ({
  link,
  catalog: { title: link },
  parts: [],
  formats: [],
  outputs: [],
});
const probed = (link: string): Probe => ({
  _tag: "probed",
  probed: {
    offer: {
      link,
      catalog: { title: link },
      parts: [],
      formats: [],
      outputs: [],
    },
    data: {},
  },
  appliedAtSite: [],
});
// An item's probe whose downloader reports the site's own id beside its
// link (`Offer.siteId`).
const probedWithId = (link: string, siteId: string): Probe => {
  const p = probed(link);
  return p._tag === "probed"
    ? { ...p, probed: { ...p.probed, offer: { ...p.probed.offer, siteId } } }
    : p;
};
const failing = (cls: DownloaderClass): DownloaderError => ({
  _tag: "engine_error",
  code: "test",
  class: cls,
});

const S = 1_000_000; // a second, in the core's microseconds

// Sign-ins where no site has one, for Sites made without the harness.
const noSignIns: SitesSignIns = {
  credential: () => Effect.succeed({ _tag: "none" }),
  useOf: () => Effect.succeed("needed" as const),
  isOff: () => Effect.succeed(false),
  expire: () => Effect.succeed({ _tag: "none" }),
};

// Whether a step held as `held` was woken by one of the keys emitted.
const woke = (keys: ReadonlyArray<string>, held: { readonly _tag: string; readonly hold?: Hold }) =>
  held.hold !== undefined && held.hold.keys.some((k) => keys.includes(k));

// A temp data folder with the core's database in it, migrated.
const dataFolder = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-sites-"))),
    // Retried: on a loaded Mac the removal meets a transient ENOTEMPTY,
    // which Node's `rm` retries only when asked to, though by then the
    // scope has closed Sites, its attempts and the database.
    (d) => Effect.promise(() => fs.promises.rm(d, { recursive: true, force: true, maxRetries: 5 })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  // The core's stamp clock, as Tasks keeps it: the later of the wall clock
  // and just after the last stamp.  A Try now's `tryAt` is one.
  let last = -Infinity;
  const stamp = Effect.map(now, (wall) => (last = Math.max(last + 1, wall)));
  return { dir, sql: db.sql, stamp };
});

// `engines`: the downloaders Sites gets in place of the fake; `budget`,
// what its fresh offers may hold in place of the shipped budget;
// `thumbnailBudget`, what its thumbnail cache may.
// `restart` drains Sites and makes another over the same data folder, as
// the next daemon would; `sites` is the one made last.
const setupWith = (
  host?: HostSettings,
  // Or made with the harness's call queue, as `fake` is.
  engines?: ReadonlyArray<Downloader> | ((calls: Queue.Queue<Call>) => ReadonlyArray<Downloader>),
  budget?: number,
  hostWith?: Partial<Pick<Host, "ensureTool" | "spawner" | "answered">>,
  thumbnailBudget?: number,
) =>
  Effect.gen(function* () {
    const { dir, sql, stamp } = yield* dataFolder;
    const keys: Array<string> = [];
    // The notices Sites reports, as Tasks' `onNotice` receives them.
    const notices: Array<{ readonly task: string; readonly code: string; readonly params: Json }> =
      [];
    const onKey = (k: string) => Effect.sync(() => void keys.push(k));
    const set: {
      route: Route;
      gentle: Gentle;
      connections?: number;
      siteKeys: Record<string, string>;
      // Whether a check on the route finds a host answering: the network
      // as Host sees it, never the real one.
      hostAnswers: boolean;
      // How many checks of a host it made.
      hostChecks: number;
    } = {
      route: { _tag: "direct" },
      gentle: "balanced",
      siteKeys: {},
      hostAnswers: true,
      hostChecks: 0,
    };
    // `pause.next`: the next attempt waits as it reads Gentle, past the
    // cooldown gate, until the test lets it go on.
    const pause: {
      next?: { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> };
    } = {};
    const settings = {
      routeTo: () => Effect.sync(() => set.route),
      gentle: Effect.suspend(() => {
        const p = pause.next;
        if (p === undefined) return Effect.succeed(set.gentle);
        delete pause.next;
        return Effect.andThen(
          Effect.andThen(Deferred.succeed(p.entered, undefined), Deferred.await(p.go)),
          Effect.sync(() => set.gentle),
        );
      }),
      connections: Effect.sync(() => set.connections),
      siteKey: (site: string) => Effect.sync(() => set.siteKeys[site]),
    };
    // `asking.next`: the next folder check waits, after the attempt ended,
    // until the test lets it go on.
    const asking: {
      next?: { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> };
    } = {};
    const base = makeHost(onKey, undefined, {
      mounts: fixedMounts,
      hostAnswers: () =>
        Effect.sync(() => {
          set.hostChecks++;
          return set.hostAnswers;
        }),
      ...(host === undefined ? {} : { settings: host }),
    });
    const folderState: typeof base.folderState = (...args) => {
      const p = asking.next;
      if (p === undefined) return base.folderState(...args);
      delete asking.next;
      return Effect.andThen(
        Effect.andThen(Deferred.succeed(p.entered, undefined), Deferred.await(p.go)),
        base.folderState(...args),
      );
    };
    const calls = yield* Queue.unbounded<Call>();
    const ended = yield* Queue.unbounded<{
      readonly task: string;
      readonly e: SiteEnded<unknown>;
    }>();
    // The real Sign-ins, on settings the test sets; a push is how a test
    // signs a site in.
    const signInSettings: {
      mode?: Mode;
      use?: "needed" | "better" | "always";
      cookiesFile?: string;
      browser?: BrowserSetting;
    } = {};
    // What a read of the local browser finds; with a `gate`, a read waits
    // at it, as one waits on the OS's key-store prompt.
    const browser: {
      cookies: ReadonlyArray<Cookie>;
      gate?: { entered: Deferred.Deferred<void>; go: Deferred.Deferred<void> };
    } = { cookies: [] };
    const signIns = yield* makeSignIns({
      sql,
      hub: yield* makeHub,
      settings: {
        mode: Effect.sync(() => signInSettings.mode ?? "auto"),
        use: Effect.sync(() => signInSettings.use ?? "needed"),
        cookiesFile: Effect.sync(() => signInSettings.cookiesFile),
        browser: Effect.sync(() => signInSettings.browser),
        browserRevision: Effect.succeed(0),
      },
      hostsOf: rules.hostsOf,
      keyOf: rules.keyOf,
      pageOf: rules.signInPageOf,
      otherAccountOf: rules.otherAccountOf,
      sessionOf: rules.sessionCookiesOf,
      takesSignIn: rules.takesSignIn,
      files: makeFiles(),
      sites: rules.signInSites,
      onKey,
      onMode: () => Effect.void,
      browsers: Effect.succeed([]),
      readBrowser: () =>
        Effect.gen(function* () {
          if (browser.gate !== undefined) {
            yield* Deferred.succeed(browser.gate.entered, undefined);
            yield* Deferred.await(browser.gate.go);
          }
          return { _tag: "read", text: cookiesTxt(browser.cookies) } as const;
        }),
    });
    const push = (site: string, cookies: ReadonlyArray<Cookie>, userAgent?: string) =>
      signIns.write(
        site,
        {
          push: {
            source: "explore",
            cookies,
            ...(userAgent === undefined ? {} : { userAgent }),
          },
        },
        undefined,
        false,
        () => ({}),
        true,
      );
    // The manifest's refused sites, as patterns; a test sets them, and
    // calls `sites.refusalsChanged` as Host does when a newer one comes.
    const refusing: { patterns: ReadonlyArray<string> } = { patterns: [] };
    const orders: { value: { readonly [site: string]: unknown } } = { value: testOrders };
    const make = makeSites({
      rules,
      host: {
        ...base,
        folderState,
        refuses: (link: string) => refuses(refusing.patterns)(link),
        // The order the tools list in force gives (`orders`), which a test
        // sets as a newer list would change it.
        orders: () => orders.value,
        ...hostWith,
      },
      settings,
      onProgress: () => Effect.void,
      onNotice: (step, code, params) =>
        Effect.sync(() => void notices.push({ task: step.task, code, params })),
      onKey,
      dataFolder: dir,
      sql,
      stamp,
      signIns,
      engines: typeof engines === "function" ? engines(calls) : (engines ?? [fake(calls)]),
      ...(budget === undefined ? {} : { freshBudget: budget }),
      ...(thumbnailBudget === undefined ? {} : { thumbnailBudget }),
    });
    let sites = yield* make;
    const restart = Effect.gen(function* () {
      yield* sites.drain;
      sites = yield* make;
    });
    const onEnd = (task: string) => (e: SiteEnded<unknown>) => Queue.offer(ended, { task, e });
    const step = (task: string, kind: "probe" | "fetch", epoch = 1): StepRef => ({
      task,
      epoch,
      kind,
    });
    // `extra`: Start now's; `tryAt`: the task's Try now stamp; `folder`: the
    // fetch's work folder; `walk`: the probe's; `item`: the item inside
    // the link the probe is for; `epoch`: the task's attempt epoch, 1 unless
    // a restart's.
    type Options = {
      readonly extra?: number;
      readonly tryAt?: number;
      readonly folder?: string;
      readonly walk?: SitesWalk;
      readonly item?: ItemKey;
      readonly epoch?: number;
    };
    const probe = (task: string, link: string, x: Options = {}) =>
      sites.probe(
        step(task, "probe", x.epoch),
        {
          link,
          ...(x.walk === undefined ? {} : { walk: x.walk }),
          ...(x.item === undefined ? {} : { item: x.item }),
        },
        onEnd(task),
        x.extra ?? 0,
        x.tryAt,
      );
    const fetch = (task: string, site: string, data: FetchData, x: Options = {}) =>
      sites.fetch(
        step(task, "fetch"),
        site,
        data,
        [],
        x.folder ?? dir,
        onEnd(task),
        x.extra ?? 0,
        x.tryAt,
      );
    // The next attempt that reached the downloader, and the next end.
    const call = Queue.take(calls);
    const end = Queue.take(ended);
    // Ends an attempt, then waits for Sites to report the step's end.
    const finish = (
      c: Call,
      outcome: { readonly ok: unknown } | { readonly error: DownloaderError },
    ) =>
      Effect.andThen(
        "ok" in outcome ? Deferred.succeed(c.end, outcome.ok) : Deferred.fail(c.end, outcome.error),
        end,
      );
    const paused = Effect.gen(function* () {
      return { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
    });
    const pauseNext = Effect.tap(paused, (p) => Effect.sync(() => void (pause.next = p)));
    const pauseFolderCheck = Effect.tap(paused, (p) => Effect.sync(() => void (asking.next = p)));
    return {
      get sites() {
        return sites;
      },
      restart,
      sql,
      stamp,
      set,
      keys,
      dir,
      probe,
      fetch,
      call,
      calls,
      end,
      finish,
      pauseNext,
      pauseFolderCheck,
      step,
      onEnd,
      signIns,
      signInSettings,
      browser,
      push,
      refusing,
      orders,
      notices,
    };
  });
const setup = setupWith();
// Every step at `site` starts signed in, with a sign-in at hand.
const signedInAt = (h: Effect.Success<typeof setup>, site: string) =>
  Effect.suspend(() => {
    h.signInSettings.use = "always";
    const name = rules.sessionCookiesOf(site)[0] ?? "sid";
    return h.push(site, [{ name, value: "v", domain: rules.hostsOf(site)[0]!, path: "/" }]);
  });

// A site's own limit runs out for hours: slowing down doesn't help, so the
// hold says when it resets, and says the same after a restart.
it.effect(
  "a limit of hours holds its site's steps as a quota that says when it resets and no Try now passes, across a restart too",
  () =>
    Effect.gen(function* () {
      const at = "1970-01-01T03:00:00.000000Z";
      // An hour in, so a time and a length from now differ.
      yield* TestClock.adjust("1 hour");
      // The site's own limit for a length.
      const error = failing({ _tag: "cooldown", on: "site", after: 2 * 3600_000 });
      const h0 = yield* setup;
      expect(yield* h0.probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      expect(yield* h0.finish(yield* h0.call, { error })).toMatchObject({
        e: {
          _tag: "hold",
          hold: {
            code: "quota",
            params: { site: "example.org", at },
            until: 3 * 3600 * S,
            tryNow: false,
          },
        },
      });
      const h = yield* setup;
      expect(yield* h.probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { error });
      yield* h.restart;
      expect(yield* h.probe("b", "https://example.org/b")).toMatchObject({
        _tag: "hold",
        hold: { code: "quota", params: { site: "example.org", at } },
      });
      // No Try now passes it: the site named when it resets.
      expect(yield* h.probe("b", "https://example.org/b", { tryAt: 1 * S })).toMatchObject({
        _tag: "hold",
        hold: { code: "quota" },
      });
    }),
);

// A downloader's own allowance (its key's, shared by all its users) is its
// own, never the site's: the wait says which downloader and when, no Try now
// passes it, and a restart reads it back.
it.effect(
  "a downloader's spent allowance holds as an allowance naming it and when it resets, which no Try now passes, across a restart too",
  () =>
    Effect.gen(function* () {
      const at = "1970-01-01T03:00:00.000000Z";
      yield* TestClock.adjust("1 hour");
      const h = yield* setup;
      expect(yield* h.probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* h.call, {
          error: failing({
            _tag: "downloader",
            why: "allowance",
            until: "1970-01-01T03:00:00.000Z",
          }),
        }),
      ).toMatchObject({
        e: {
          _tag: "hold",
          hold: {
            code: "allowance",
            params: { site: "example.org", at, own: false },
            until: 3 * 3600 * S,
            tryNow: false,
          },
        },
      });
      yield* h.restart;
      expect(yield* h.probe("b", "https://example.org/b", { tryAt: 1 * S })).toMatchObject({
        _tag: "hold",
        hold: { code: "allowance", params: { site: "example.org", at }, tryNow: false },
      });
    }),
);

it.effect("a limit of an hour or less holds as a cooldown that offers Try now", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    expect(yield* h.probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
    expect(
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 3600_000 }),
      }),
    ).toMatchObject({ e: { _tag: "hold", hold: { code: "cooldown", tryNow: true } } });
  }),
);

it.effect("a cooldown holds every step at its site on its route, and a new route lifts it", () =>
  Effect.gen(function* () {
    const { sites, set, keys, probe, call, finish } = yield* setup;
    expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
    const a = yield* call;
    const ended = yield* finish(a, {
      error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
    });
    expect(ended).toMatchObject({
      task: "a",
      e: { _tag: "hold", hold: { code: "cooldown", until: 600 * S } },
    });
    yield* TestClock.adjust("1 minute");
    // Another step at the site is held, not sent to a site that said stop.
    const b = yield* probe("b", "https://example.org/b");
    expect(b).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", params: { site: "example.org" }, until: 600 * S, tryNow: true },
    });
    // Another site goes on.
    expect(yield* probe("y", "https://www.youtube.com/watch?v=aaaaaaaaaaa")).toEqual({
      _tag: "started",
    });
    // A proxy is a new route, which the cooldown doesn't cover: the held
    // step's keys wake on the change.
    set.route = { _tag: "proxy", url: "http://127.0.0.1:9" };
    yield* sites.routeChanged;
    expect(b._tag === "hold" && b.hold.keys.some((k) => keys.includes(k))).toBe(true);
    expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    // Back on the route it was asked on, the cooldown still holds.
    set.route = { _tag: "direct" };
    expect(yield* probe("c", "https://example.org/c")).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown" },
    });
  }),
);

// An item the site serves later (a premiere) holds its step with no engine
// running, until the time the site gives, or for 15 minutes when it gives
// none; either hold reaches clients as the contract carries it.
it.effect(
  "an item the site serves later holds until its time, or 15 minutes when it gives none",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const held = (task: string, at?: string) =>
        Effect.gen(function* () {
          // Past the site's spacing since the last probe.
          yield* TestClock.adjust("1 minute");
          yield* probe(task, `https://example.org/${task}`);
          const ended = yield* finish(yield* call, {
            error: failing(at === undefined ? { _tag: "not_yet" } : { _tag: "not_yet", at }),
          });
          expect(ended.e._tag).toBe("hold");
          const hold = (ended.e as { readonly hold: Hold }).hold;
          const sent = decodeStrict(ContractHold, holdView(hold));
          if (Result.isFailure(sent)) throw new Error(JSON.stringify(sent.failure));
          return sent.success;
        });
      expect(yield* held("a")).toMatchObject({
        code: "not_yet_untimed",
        params: { site: "example.org" },
        until: rfc3339((yield* now) + 15 * 60 * S),
      });
      // A time that doesn't parse is no time.
      expect(yield* held("b", "when it's ready")).toMatchObject({
        code: "not_yet_untimed",
        until: rfc3339((yield* now) + 15 * 60 * S),
      });
      expect(yield* held("c", "2026-11-20T10:00:00Z")).toMatchObject({
        code: "not_yet",
        params: { at: "2026-11-20T10:00:00.000000Z" },
        until: "2026-11-20T10:00:00.000000Z",
      });
    }),
);

it.effect("a cooldown narrowed to one kind of request, or given by another site's host", () =>
  Effect.gen(function* () {
    const { probe, fetch, call, finish } = yield* setup;
    yield* probe("a", "https://example.org/a");
    const a = yield* call;
    const ok = yield* finish(a, { ok: probed(a.link) });
    const data = ((ok.e as { value: Probed }).value as Probed).fetchData;
    yield* TestClock.adjust("1 minute");
    // The site limits its fetches apart: probes at it go on.
    yield* fetch("f", "example.org", data);
    yield* finish(yield* call, {
      error: failing({ _tag: "cooldown", on: { request: "fetch" } }),
    });
    yield* TestClock.adjust("1 minute");
    expect(yield* fetch("g", "example.org", data)).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", until: 60 * S + 15 * 60 * S },
    });
    expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    yield* finish(yield* call, {
      error: failing({ _tag: "cooldown", on: "site", host: "www.youtube.com" }),
    });
    // The cooldown is the site's whose host gave it.
    yield* TestClock.adjust("1 minute");
    expect(yield* probe("y", "https://youtu.be/aaaaaaaaaaa")).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", params: { site: "youtube" } },
    });
  }),
);

it.effect("a backoff holds only its own step; its own ladder grows", () =>
  Effect.gen(function* () {
    const { probe, call, finish } = yield* setup;
    yield* probe("a", "https://example.org/a");
    expect(yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })).toMatchObject({
      e: {
        _tag: "hold",
        hold: { code: "backoff", until: 5 * S, tryNow: true },
      },
    });
    // Another step at the site goes on: a limit that is the site's is a
    // cooldown, never a backoff.
    yield* TestClock.adjust("4 seconds");
    expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    yield* finish(yield* call, { ok: probed("https://example.org/b") });
    // The step's second backoff in a row waits longer.
    yield* TestClock.adjust("10 seconds");
    expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
    expect(yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })).toMatchObject({
      e: { _tag: "hold", hold: { code: "backoff", until: 14 * S + 30 * S } },
    });
  }),
);

// A site this network may block answers nothing: from its second request
// in a row that got no answer, the step holds `no_answer`, which says a VPN
// or proxy may be needed, until its host's next check, also when offered
// again early; a request the site answered, as a 503,
// stays a backoff, which no VPN helps, and starts the count again.
it.effect(
  "a backoff holds no_answer from the second request in a row that got no answer, until its host's next check and when offered again early, and one the site answered stays a backoff and starts the count again",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      const answered = failing({ _tag: "backoff" });
      const heldAs = (code: string, until?: number) => ({
        e: { _tag: "hold", hold: { code, ...(until === undefined ? {} : { until }) } },
      });
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: silent })).toMatchObject(heldAs("backoff", 5 * S));
      yield* TestClock.adjust("5 seconds");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: silent })).toMatchObject({
        e: {
          _tag: "hold",
          hold: {
            code: "no_answer",
            params: { site: "example.org" },
            until: 5 * S + 10 * S,
            tryNow: true,
          },
        },
      });
      yield* TestClock.adjust("5 seconds");
      expect(yield* probe("a", "https://example.org/a")).toMatchObject({
        _tag: "hold",
        hold: { code: "no_answer", until: 5 * S + 10 * S },
      });
      yield* TestClock.adjust("5 seconds");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: answered })).toMatchObject(heldAs("backoff"));
      yield* TestClock.adjust("2 minutes");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: silent })).toMatchObject(heldAs("backoff"));
    }),
);

// The network coming back needs no one: the steps that got no answer from
// one host wait on that host together, which a check on the route finds
// answering again, so none waits out a backoff of its own, and none starts
// its tool while the host stays quiet.
it.effect(
  "steps that got no answer from one host wait on it together: none starts its tool while it stays quiet, one goes out within 10 seconds of it answering, and that one's first bytes let every other go, however long it was quiet",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, set } = yield* setup;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      const quiet = { _tag: "hold", hold: { code: "no_answer", params: { site: "example.org" } } };
      set.hostAnswers = false;
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, { error: silent });
      yield* TestClock.adjust("5 seconds");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: silent })).toMatchObject({ e: quiet });
      // Another step for the same host, past the site's own spacing, waits
      // with it, its tool not started.
      yield* TestClock.adjust("3 seconds");
      expect(yield* probe("b", "https://example.org/b")).toMatchObject(quiet);
      // Offline for twenty minutes: still nothing starts.
      yield* TestClock.adjust("20 minutes");
      expect(yield* probe("a", "https://example.org/a")).toMatchObject(quiet);
      expect(yield* probe("b", "https://example.org/b")).toMatchObject(quiet);
      // Back: within 10 seconds one step goes out; the other waits on it
      // with no time of its own, so it isn't offered again until it ends.
      set.hostAnswers = true;
      yield* TestClock.adjust("10 seconds");
      expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      const trial = yield* call;
      yield* TestClock.adjust("3 seconds");
      const waiting = yield* probe("b", "https://example.org/b");
      expect(waiting).toMatchObject(quiet);
      expect((waiting as { hold: Hold }).hold.until).toBeUndefined();
      // a's first bytes: b goes while a still runs.
      yield* (trial.report as ProbeReport).progress({ unit: "bytes", done: 1, total: 10 });
      expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    }),
);

// A host that takes the check but whose trial still gets no answer, as a
// network that blocks a site by name: the trial's silence puts the host
// back to quiet, checked again later each time, so a blocked site costs one
// step's try per check, never one per step, whichever step the trial is.
it.effect(
  "a host that answers the check while its trial still gets no answer is checked again after 10 seconds, then 30, then each minute, letting one step out each time, a step that never asked before included",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      const quiet = { _tag: "hold", hold: { code: "no_answer" } };
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, { error: silent });
      yield* TestClock.adjust("5 seconds");
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, { error: silent });
      for (const [i, wait] of [10, 30, 60, 60].entries()) {
        yield* TestClock.adjust(`${wait - 1} seconds`);
        expect(yield* probe("a", "https://example.org/a")).toMatchObject(quiet);
        yield* TestClock.adjust("1 second");
        // A fresh step each time: its first silence counts as the trial's.
        const trial = `t${i}`;
        expect(yield* probe(trial, `https://example.org/${trial}`)).toEqual({ _tag: "started" });
        yield* TestClock.adjust("3 seconds");
        expect(yield* probe("a", "https://example.org/a")).toMatchObject(quiet);
        yield* finish(yield* call, { error: silent });
      }
    }),
);

// A trial that ends with no word on its host, as when its download is
// paused, frees the host for the next step offered, which checks it again.
it.effect(
  "a quiet host's trial stopped by a pause passes to the next step offered, which checks the host again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, { error: silent });
      yield* TestClock.adjust("5 seconds");
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, { error: silent });
      yield* TestClock.adjust("10 seconds");
      expect(yield* h.probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
      yield* h.call;
      yield* TestClock.adjust("3 seconds");
      expect(yield* h.probe("c", "https://example.org/c")).toMatchObject({
        _tag: "hold",
        hold: { code: "no_answer" },
      });
      yield* h.sites.stop(h.step("b", "probe"));
      yield* TestClock.adjust("3 seconds");
      expect(yield* h.probe("c", "https://example.org/c")).toEqual({ _tag: "started" });
    }),
);

// A quiet host is checked only by a step nothing else holds, so a step
// held by its site's spacing or a full slot never passes the check, or the
// trial, from step to step.
it.effect("a step its site's spacing holds never checks a quiet host", () =>
  Effect.gen(function* () {
    const { probe, call, finish, set } = yield* setup;
    const silent = failing({ _tag: "backoff", noAnswer: true });
    yield* probe("a", "https://example.org/a");
    yield* finish(yield* call, { error: silent });
    yield* TestClock.adjust("5 seconds");
    yield* probe("a", "https://example.org/a");
    yield* finish(yield* call, { error: silent });
    yield* TestClock.adjust("10 seconds");
    expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    expect(set.hostChecks).toBe(1);
    for (const id of ["c", "d", "e"])
      expect(yield* probe(id, `https://example.org/${id}`)).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing" },
      });
    expect(set.hostChecks).toBe(1);
  }),
);

// A probe's ceilings: what stops a downloader that goes round or hangs.
const backedOff = (task: string) => ({ task, e: { _tag: "hold", hold: { code: "backoff" } } });

it.effect("a probe past 40 requests is stopped, its scope closed, and backs off", () =>
  Effect.gen(function* () {
    const { sites, probe, call, end, step } = yield* setup;
    yield* probe("a", "https://example.org/a");
    const c = yield* call;
    const report = c.report as ProbeReport;
    yield* report.requests(40);
    expect(sites.running(step("a", "probe"))).toBe(true);
    expect(yield* Deferred.isDone(c.closed)).toBe(false);
    yield* report.requests(41);
    expect(yield* end).toMatchObject(backedOff("a"));
    yield* Deferred.await(c.closed);
  }),
);

it.effect(
  "a list's probe may make 20 more requests for each row it has listed, or reached and holds for a later batch",
  () =>
    Effect.gen(function* () {
      const { sites, probe, call, end, step } = yield* setup;
      const list = "https://example.org/list";
      yield* probe("a", list, { walk: walkOf([]).walk });
      const c = yield* call;
      const report = c.report as ProbeReport;
      yield* report.list({ link: list, kind: "playlist", newestFirst: false });
      yield* report.entries(
        [1, 2].map((position) => ({
          link: `https://example.org/${position}`,
          isList: false,
          position,
        })),
        { position: 2 },
      );
      yield* report.requests(80);
      yield* report.requests(100, 3);
      expect(sites.running(step("a", "probe"))).toBe(true);
      expect(yield* Deferred.isDone(c.closed)).toBe(false);
      yield* report.requests(101, 3);
      expect(yield* end).toMatchObject(backedOff("a"));
      yield* Deferred.await(c.closed);
    }),
);

it.effect(
  "a probe that reports nothing for 2 minutes beyond its spacing is stopped and backs off, each report starting the wait over; a fetch never is",
  () =>
    Effect.gen(function* () {
      const { sites, probe, fetch, call, end, finish, step } = yield* setup;
      yield* probe("f", "https://example.org/f");
      const f = yield* call;
      const ok = yield* finish(f, { ok: probed(f.link) });
      const data = ((ok.e as { value: Probed }).value as Probed).fetchData;
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "https://example.org/a");
      const c = yield* call;
      const spacing = (yield* c.run.spacing.get) ?? 0;
      expect(spacing).toBeGreaterThan(0);
      const quiet = 2 * 60_000 + spacing;
      yield* TestClock.adjust(quiet - 1);
      yield* c.report.notice({ code: "test" });
      yield* TestClock.adjust(quiet - 1);
      expect(sites.running(step("a", "probe"))).toBe(true);
      expect(yield* Deferred.isDone(c.closed)).toBe(false);
      yield* TestClock.adjust(1);
      expect(yield* end).toMatchObject(backedOff("a"));
      yield* Deferred.await(c.closed);
      yield* TestClock.adjust("1 minute");
      yield* fetch("f", "example.org", data);
      const fetching = yield* call;
      yield* TestClock.adjust("1 hour");
      expect(sites.running(step("f", "fetch"))).toBe(true);
      expect(yield* Deferred.isDone(fetching.closed)).toBe(false);
    }),
);

it.effect("a wait the tool announces, as until a rate limit resets, is not a probe's silence", () =>
  Effect.gen(function* () {
    const { probe, call, end } = yield* setup;
    yield* probe("a", "https://example.org/a");
    const c = yield* call;
    const quiet = 2 * 60_000 + ((yield* c.run.spacing.get) ?? 0);
    const wait = 15 * 60_000;
    yield* (c.report as ProbeReport).waiting(wait);
    yield* TestClock.adjust(wait + quiet - 1);
    expect(yield* Deferred.isDone(c.closed)).toBe(false);
    yield* TestClock.adjust(1);
    expect(yield* end).toMatchObject(backedOff("a"));
  }),
);

// gallery-dl's Facebook reader waits a minute, announced, for each photo of a
// set whose file it can't find, and goes on to the next: a probe that only
// ever announces waits is stopped, while one that lists rows between them goes on.
it.effect(
  "a probe that announces more than five waits in a row with no row between is stopped and backs off, a row starting the count over",
  () =>
    Effect.gen(function* () {
      const { probe, call, end } = yield* setup;
      const list = "https://example.org/list";
      const w = walkOf([]);
      yield* probe("a", list, { walk: w.walk });
      const c = yield* call;
      const report = c.report as ProbeReport;
      yield* report.list({ link: list, kind: "playlist", newestFirst: false });
      const wait = () => report.waiting(60_000);
      for (let i = 0; i < 4; i++) yield* wait();
      yield* report.entries([{ link: "https://example.org/1", isList: false, position: 1 }], {
        position: 1,
      });
      // The tool's own sleep between requests is the spacing, no wait to count.
      const spacing = (yield* c.run.spacing.get) ?? 0;
      for (let i = 0; i < 30; i++) yield* report.waiting(spacing);
      for (let i = 0; i < 5; i++) yield* wait();
      expect(yield* Deferred.isDone(c.closed)).toBe(false);
      yield* wait();
      expect(yield* end).toMatchObject(backedOff("a"));
      yield* Deferred.await(c.closed);
    }),
);

it.effect("the time the core takes to take a probe's report is never the probe's silence", () =>
  Effect.gen(function* () {
    const { probe, call, end } = yield* setup;
    const list = "https://example.org/list";
    const taken = yield* Deferred.make<void>();
    const w = walkOf([], {
      entries: () => Effect.as(Deferred.await(taken), "more" as const),
    });
    yield* probe("a", list, { walk: w.walk });
    const c = yield* call;
    const report = c.report as ProbeReport;
    const quiet = 2 * 60_000 + ((yield* c.run.spacing.get) ?? 0);
    yield* report.list({ link: list, kind: "playlist", newestFirst: false });
    const batch = yield* Effect.forkChild(
      report.entries([{ link: "https://example.org/1", isList: false, position: 1 }], {
        position: 1,
      }),
    );
    yield* TestClock.adjust("1 hour");
    expect(yield* Deferred.isDone(c.closed)).toBe(false);
    yield* Deferred.succeed(taken, undefined);
    yield* Fiber.join(batch);
    yield* TestClock.adjust(quiet - 1);
    expect(yield* Deferred.isDone(c.closed)).toBe(false);
    yield* TestClock.adjust(1);
    expect(yield* end).toMatchObject(backedOff("a"));
  }),
);

// A local server taking TCP connections on `port` (any free one when 0),
// as a proxy that is up does, until the test's scope ends.
const listening = (port = 0) =>
  Effect.acquireRelease(
    Effect.callback<net.Server>((resume) => {
      const server = net.createServer((socket) => socket.destroy());
      server.listen(port, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.callback<void>((resume) => void server.close(() => resume(Effect.void))),
  ).pipe(Effect.map((server) => (server.address() as net.AddressInfo).port));

// Bug: a backoff carried no route, so a new route, such as a dead proxy
// cleared, never freed a step backing off on the old one.
it.effect(
  "a backoff is bound to its route: a new route wakes its step and lets it go, its ladder starting over there",
  () =>
    Effect.gen(function* () {
      const { sites, set, keys, probe, call, finish } = yield* setup;
      // At the fixture site, which spaces nothing.
      const link = "http://fixture.test/item/f";
      yield* probe("f", link);
      yield* finish(yield* call, { error: failing({ _tag: "backoff" }) });
      yield* TestClock.adjust("10 seconds");
      yield* probe("f", link);
      const held = yield* finish(yield* call, { error: failing({ _tag: "backoff" }) });
      expect(held).toMatchObject({ e: { _tag: "hold", hold: { code: "backoff", until: 40 * S } } });
      set.route = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` };
      yield* sites.routeChanged;
      const hold = (held.e as { hold: Hold }).hold;
      expect(hold.keys.some((k) => keys.includes(k))).toBe(true);
      expect(yield* probe("f", link)).toEqual({ _tag: "started" });
      expect(yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })).toMatchObject({
        e: { _tag: "hold", hold: { code: "backoff", until: 15 * S } },
      });
    }).pipe(Effect.scoped),
);

// This computer's proxy (the `system` route) holds as the user's own does,
// in words that name the computer's.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["the user's", false, "route_down"],
  ["this computer's", true, "system_proxy_down"],
] as const)(
  "%s proxy that takes no connection holds every step on it until a check finds it back, costing none an attempt",
  ([, computer, code]) =>
    Effect.gen(function* () {
      const { set, keys, probe, call, finish } = yield* setup;
      // A port nothing listens on, until the proxy comes back on it; its
      // address carries a password, which the hold's params, all a client
      // sees of it, never show.
      const port = yield* Effect.scoped(listening());
      set.route = {
        _tag: "proxy",
        url: `http://u:pw@127.0.0.1:${port}`,
        ...(computer ? { computer: true as const } : {}),
      };
      yield* probe("a", "http://fixture.test/item/a");
      const down = (until: number) => ({
        _tag: "hold",
        hold: { code, since: 0, until },
      });
      const held = yield* finish(yield* call, { error: failing({ _tag: "backoff" }) });
      expect(held).toMatchObject({ e: down(30 * S) });
      expect((held.e as { hold: Hold }).hold.params).toEqual({ route: "http_proxy" });
      // Another step on it waits too, sending nothing.
      const b = yield* probe("b", "http://fixture.test/item/b");
      expect(b).toMatchObject(down(30 * S));
      // Checked again 30 seconds on, still down: it waits on.
      yield* TestClock.adjust("30 seconds");
      expect(yield* probe("b", "http://fixture.test/item/b")).toMatchObject(down(60 * S));
      yield* listening(port);
      yield* TestClock.adjust("30 seconds");
      expect(yield* probe("a", "http://fixture.test/item/a")).toEqual({ _tag: "started" });
      // The check that found it back woke the step still held on it.
      expect(b._tag === "hold" && b.hold.keys.some((k) => keys.includes(k))).toBe(true);
      // The wait cost the step no attempt: its first backoff is the shortest.
      expect(yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })).toMatchObject({
        e: { _tag: "hold", hold: { code: "backoff", until: 65 * S } },
      });
    }).pipe(Effect.scoped),
);

// The computer's proxy while the OS has never answered (settings.ts,
// `computerRoute`): no step goes out directly for want of an answer.
it.effect(
  "while this computer's proxy is unread, a step holds as that proxy down, sending nothing",
  () =>
    Effect.gen(function* () {
      const { set, probe, calls } = yield* setup;
      set.route = { _tag: "proxy", url: "", computer: true };
      expect(yield* probe("a", "http://fixture.test/item/a")).toMatchObject({
        _tag: "hold",
        hold: { code: "system_proxy_down", since: 0, until: 30 * S },
      });
      expect(yield* Queue.size(calls)).toBe(0);
    }).pipe(Effect.scoped),
);

// Bug: only the Dispatcher kept a backoff, so a step offered again before
// its time, by anything that didn't bring the hold back, went out at once.
it.effect(
  "a backoff holds its step whenever it is offered, Start now included, but for a Try now newer than it",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      // At the fixture site, which spaces nothing.
      const link = "http://fixture.test/item/f";
      yield* probe("f", link);
      yield* finish(yield* call, { error: failing({ _tag: "backoff" }) });
      yield* TestClock.adjust("2 seconds");
      const held = { _tag: "hold", hold: { code: "backoff", since: 0, until: 5 * S } };
      expect(yield* probe("f", link)).toMatchObject(held);
      expect(yield* probe("f", link, { extra: 1 })).toMatchObject(held);
      expect(yield* probe("f", link, { tryAt: 0 })).toMatchObject(held);
      expect(yield* probe("f", link, { tryAt: 1 * S })).toEqual({ _tag: "started" });
    }),
);

// Bug: Sites kept cooldowns and backoffs in memory only, so a crash, an
// update's relaunch or Quit and reopen sent every step straight back to a
// site that had just said slow down.
it.effect("a restart escapes no cooldown or backoff, nor resets a step's ladder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.set.gentle = "off";
    // A cooldown at example.org; one on YouTube's fetches alone; and at the
    // fixture site, which spaces nothing, a step's two backoffs in a row.
    yield* h.probe("a", "https://example.org/a");
    yield* h.finish(yield* h.call, {
      error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
    });
    const y = "https://youtu.be/aaaaaaaaaaa";
    yield* h.probe("y", y);
    const ok = yield* h.finish(yield* h.call, { ok: probed(y) });
    const data = (ok.e as { value: Probed }).value.fetchData;
    yield* h.probe("f", "http://fixture.test/item/f");
    yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    yield* TestClock.adjust("5 seconds");
    yield* h.fetch("g", "youtube", data);
    yield* h.finish(yield* h.call, {
      error: failing({ _tag: "cooldown", on: { request: "fetch" }, after: 600_000 }),
    });
    yield* h.probe("f", "http://fixture.test/item/f");
    const second = yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    yield* h.restart;
    // Offered at start, each step gets its hold back, and a cooldown its
    // narrowing: YouTube's probes go on.
    expect(yield* h.probe("b", "https://example.org/b")).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", since: 0, until: 600 * S },
    });
    expect(yield* h.fetch("g", "youtube", data)).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", since: 5 * S, until: 605 * S },
    });
    expect(yield* h.probe("z", "https://youtu.be/bbbbbbbbbbb")).toEqual({ _tag: "started" });
    yield* h.finish(yield* h.call, { ok: probed("https://youtu.be/bbbbbbbbbbb") });
    const f = yield* h.probe("f", "http://fixture.test/item/f");
    expect(f).toMatchObject({ _tag: "hold", hold: { code: "backoff" } });
    expect(f._tag === "hold" && f.hold).toEqual((second.e as { readonly hold: Hold }).hold);
    // Its third backoff in a row waits longer than its second.
    yield* TestClock.adjust("30 seconds");
    expect(yield* h.probe("f", "http://fixture.test/item/f")).toEqual({ _tag: "started" });
    const third = (yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) })).e as {
      readonly hold: Hold;
    };
    expect(third.hold.until! - third.hold.since).toBeGreaterThan(30 * S);
  }),
);

const DAY_MS = 24 * 60 * 60 * 1000;

// Bug: a cooldown or a backoff begun while the clock ran ahead, as a wrong
// RTC or a restored snapshot sets it, held until the clock caught up again
// once it was set right, across every restart.
it.effect(
  "a hold begun while the clock ran ahead lasts only as long once the clock is set right",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* TestClock.setTime(365 * DAY_MS);
      // A Try now made before both holds began, which never passes them.
      const early = yield* h.stamp;
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      yield* h.probe("f", "http://fixture.test/item/f");
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", after: 60_000 }) });
      yield* TestClock.setTime(60_000);
      // Set right while the daemon runs, and still so after a restart.
      const holds = Effect.gen(function* () {
        expect(yield* h.probe("b", "https://example.org/b", { tryAt: early })).toMatchObject({
          _tag: "hold",
          hold: { code: "cooldown", since: 60 * S, until: 660 * S },
        });
        expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: early })).toMatchObject({
          _tag: "hold",
          hold: { code: "backoff", since: 60 * S, until: 120 * S },
        });
      });
      yield* holds;
      yield* TestClock.adjust("30 seconds");
      yield* h.restart;
      yield* holds;
      yield* TestClock.adjust("30 seconds");
      expect(yield* h.probe("f", "http://fixture.test/item/f")).toEqual({ _tag: "started" });
      yield* TestClock.adjust("9 minutes");
      expect(yield* h.probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    }),
);

// Bug: a step's retries written while the clock ran ahead, when nothing
// ended them, stayed until the clock caught up again.
it.effect(
  "a step's retries written while the clock ran ahead still go once it stays quiet after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* TestClock.setTime(365 * DAY_MS);
      yield* h.probe("g", "http://fixture.test/item/g");
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      // Its task is cancelled: its step is never offered again.
      yield* TestClock.setTime(60_000);
      yield* h.restart;
      yield* TestClock.adjust("2 days");
      yield* h.probe("k", "http://fixture.test/item/k");
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      const left = yield* h.sql<{ readonly task: string }>`SELECT task FROM sites_retries`;
      expect(left.map((r) => r.task)).toEqual(["k"]);
    }),
);

// Bug: Try now compared its stamp, which never goes back, with a hold's
// wall-clock start, so once the clock stepped back a failed trial's new
// hold looked older than the Try now it had just spent.
it.effect("a Try now made before the clock stepped back passes no hold begun since", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // At the fixture site, which spaces nothing: a cooldown on its fetches,
    // and a probe's backoff, which it doesn't cover.
    yield* TestClock.setTime(DAY_MS);
    yield* h.probe("p", "http://fixture.test/item/p");
    const ok = yield* h.finish(yield* h.call, { ok: probed("http://fixture.test/item/p") });
    const data = (ok.e as { value: Probed }).value.fetchData;
    yield* h.fetch("g", "fixture", data);
    const limited = failing({ _tag: "cooldown", on: { request: "fetch" }, after: 600_000 });
    yield* h.finish(yield* h.call, { error: limited });
    yield* h.probe("f", "http://fixture.test/item/f");
    yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    // Try now, a second after both began.
    yield* TestClock.adjust("1 second");
    const tried = yield* h.stamp;
    yield* TestClock.setTime(60_000);
    // Each trial goes out, and fails again.
    expect(yield* h.fetch("g", "fixture", data, { tryAt: tried })).toEqual({ _tag: "started" });
    yield* h.finish(yield* h.call, { error: limited });
    expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: tried })).toEqual({
      _tag: "started",
    });
    yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    expect(yield* h.fetch("g", "fixture", data, { tryAt: tried })).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown" },
    });
    expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: tried })).toMatchObject({
      _tag: "hold",
      hold: { code: "backoff" },
    });
    // A Try now made since passes each again.
    const again = yield* h.stamp;
    expect(yield* h.fetch("g", "fixture", data, { tryAt: again })).toEqual({ _tag: "started" });
    expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: again })).toEqual({
      _tag: "started",
    });
  }),
);

// Bug: a site's last request start, made while the clock ran ahead, held
// its next request until the clock caught up again once it was set right.
it.effect("after the clock steps back, a site's next request waits one spacing, from then", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.set.gentle = "off";
    yield* TestClock.setTime(DAY_MS);
    yield* h.probe("a", "https://example.org/a");
    yield* h.finish(yield* h.call, { ok: probed("https://example.org/a") });
    yield* TestClock.setTime(60_000);
    expect(yield* h.probe("b", "https://example.org/b")).toMatchObject({
      _tag: "hold",
      hold: { code: "pacing", until: 61 * S },
    });
    yield* TestClock.adjust("1 second");
    expect(yield* h.probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
  }),
);

// Bug: a step's retries stayed for as long as the daemon ran once the step
// failed, was cancelled or its task moved to a later epoch; and a task that
// ended cancelled or was removed kept them a day, as a paused one does.
it.effect(
  "a step's retries go when it ends, when its task moves on or ends, or once it stays quiet",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const kept = Effect.map(
        h.sql<{ readonly task: string }>`SELECT task FROM sites_retries ORDER BY task`,
        (rows) => rows.map((r) => r.task),
      );
      const item = (task: string) => `http://fixture.test/item/${task}`;
      const waitOf = (e: unknown) => {
        const { hold } = e as { readonly hold: Hold };
        return hold.until! - hold.since;
      };
      let firstWait = 0;
      for (const task of ["a", "b", "c", "d", "e", "g", "x"]) {
        yield* h.probe(task, item(task));
        const { e } = yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
        if (task === "e") firstWait = waitOf(e);
      }
      expect(yield* kept).toEqual(["a", "b", "c", "d", "e", "g", "x"]);
      yield* TestClock.adjust("5 seconds");
      // a succeeds, b fails for good and c's item is gone; d's task restarts
      // in a new epoch, as Retry does; e's is paused, so its step is left
      // alone; g's is cancelled while no daemon ran to hear it, so its step is
      // never offered again; x's ends cancelled, which Tasks tells Sites.
      yield* h.probe("a", item("a"));
      yield* h.finish(yield* h.call, { ok: probed(item("a")) });
      yield* h.probe("b", item("b"));
      yield* h.finish(yield* h.call, { error: failing({ _tag: "final" }) });
      yield* h.probe("c", item("c"));
      yield* h.finish(yield* h.call, { error: { _tag: "gone" } });
      yield* h.sites.probe(
        { task: "d", epoch: 2, kind: "probe" },
        { link: item("d") },
        h.onEnd("d"),
      );
      yield* h.sites.taskEnded("x");
      expect(yield* kept).toEqual(["e", "g"]);
      yield* h.finish(yield* h.call, { ok: probed(item("d")) });
      // Quiet for days: offered again, e's step starts its ladder over, and
      // g's go as another step's are written.
      yield* TestClock.adjust("2 days");
      yield* h.probe("e", item("e"));
      const { e } = yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      expect(waitOf(e)).toBe(firstWait);
      yield* h.probe("f", item("f"));
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      expect(yield* kept).toEqual(["e", "f"]);
    }),
);

// A fetch whose data the site calls stale asks for one fresh probe; a
// second before the site answers would only ask again, so it backs off.
it.effect(
  "a fetch reprobes once, across a restart too, until bytes come, which start its retries over",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // At the fixture site, which spaces nothing.
      const link = "http://fixture.test/item/f";
      yield* h.probe("p", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      const stale = failing({ _tag: "reprobe" });
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "reprobe" },
      });
      yield* h.restart;
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "hold", hold: { code: "backoff", until: 5 * S } },
      });
      yield* TestClock.adjust("5 seconds");
      yield* h.fetch("f", "fixture", data);
      const second = (yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) }))
        .e as { readonly hold: Hold };
      const wait = (hold: Hold) => hold.until! - hold.since;
      // Bytes come: the site answers, and though the step is paused before
      // it meets another error, its next backoff and next reprobe are its
      // first again.
      yield* TestClock.adjust("30 seconds");
      yield* h.fetch("f", "fixture", data);
      const c = yield* h.call;
      yield* c.report.progress({ done: 10, total: 100, unit: "bytes" });
      yield* h.sites.stop(h.step("f", "fetch"));
      yield* h.fetch("f", "fixture", data);
      const first = (yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) })).e as {
        readonly hold: Hold;
      };
      expect(wait(first.hold)).toBeLessThan(wait(second.hold));
      // So do bytes in the attempt that then meets the error.
      yield* TestClock.adjust("5 seconds");
      yield* h.fetch("f", "fixture", data);
      const d = yield* h.call;
      yield* d.report.progress({ done: 10, total: 100, unit: "bytes" });
      const again = (yield* h.finish(d, { error: failing({ _tag: "backoff" }) })).e as {
        readonly hold: Hold;
      };
      expect(wait(again.hold)).toBe(wait(first.hold));
      yield* TestClock.adjust("5 seconds");
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "reprobe" },
      });
    }),
);

it.effect("an error met while the folder is full or unusable is the folder's, at no attempt", () =>
  Effect.gen(function* () {
    const { sites, dir, probe, fetch, call, end, finish, pauseFolderCheck, step, onEnd } =
      yield* setup;
    yield* probe("a", "https://example.org/a");
    const ok = yield* finish(yield* call, { ok: probed("https://example.org/a") });
    const data = ((ok.e as { value: Probed }).value as Probed).fetchData;
    const noSpace: DownloaderError = {
      _tag: "engine_error",
      code: "no_space",
      class: { _tag: "backoff" },
    };
    // More left to write than any disk holds: the folder's own hold, which
    // every step writing there shares.
    yield* TestClock.adjust("1 minute");
    let runningAtEnd: boolean | undefined;
    yield* sites.fetch(step("f", "fetch"), "example.org", data, [], dir, (e) =>
      Effect.suspend(() => {
        runningAtEnd = sites.running(step("f", "fetch"));
        return onEnd("f")(e);
      }),
    );
    const f = yield* call;
    yield* f.report.progress({ done: 10, total: Number.MAX_SAFE_INTEGER, unit: "bytes" });
    // Bug: the step counted as not running while its folder was asked
    // about, so Tasks could offer it again, and the new attempt stopped
    // this one before its error held anything.
    // Bug: it still counted as running while its end was reported, so
    // Tasks, handling that end, read a step that had ended as one going on.
    const asked = yield* pauseFolderCheck;
    yield* Deferred.fail(f.end, noSpace);
    yield* Deferred.await(asked.entered);
    expect(sites.running(step("f", "fetch"))).toBe(true);
    yield* Deferred.succeed(asked.go, undefined);
    expect(yield* end).toMatchObject({
      e: {
        _tag: "hold",
        // Only a person makes room.
        hold: {
          code: "folder_full",
          params: { path: dir },
          keys: ["refusals"],
        },
      },
    });
    expect(runningAtEnd).toBe(false);
    // Room for the rest by now, as when another program's file was deleted:
    // the error's own class decides, and a full disk's tries again.
    yield* TestClock.adjust("1 minute");
    yield* fetch("g", "example.org", data, { folder: dir });
    const g = yield* call;
    yield* g.report.progress({ done: 10, total: 20, unit: "bytes" });
    expect(yield* finish(g, { error: noSpace })).toMatchObject({
      e: { _tag: "hold", hold: { code: "backoff" } },
    });
    // A folder this machine can't use, here a file: whatever the error,
    // picking a folder fixes it.
    const file = path.join(dir, "not-a-folder");
    fs.writeFileSync(file, "");
    yield* TestClock.adjust("1 minute");
    yield* fetch("h", "example.org", data, { folder: file });
    expect(yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })).toMatchObject({
      e: { _tag: "failed", failure: { code: "pick_folder", params: { path: file } } },
    });
  }),
);

it.effect(
  "Try now lets one step through a cooldown as its trial, the others Try now let up waiting on that trial, and the trial's end decides for every step, waking them",
  () =>
    Effect.gen(function* () {
      const { keys, probe, call, finish } = yield* setup;
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      yield* TestClock.adjust("1 minute");
      // A Try now older than the cooldown passes nothing.
      const held = yield* probe("b", "https://example.org/b", { tryAt: 0 });
      expect(held).toMatchObject({ _tag: "hold" });
      expect(yield* probe("b", "https://example.org/b", { tryAt: 30 * S })).toEqual({
        _tag: "started",
      });
      // One trial at a time: another step Try now let up waits on it, and
      // says so, still bound by the cooldown's end.
      const waiting = yield* probe("c", "https://example.org/c", { tryAt: 30 * S });
      expect(waiting).toMatchObject({
        _tag: "hold",
        hold: {
          code: "after_trial",
          params: { site: "example.org" },
          until: 600 * S,
          tryNow: false,
          startNow: false,
        },
      });
      // It failed: the cooldown starts again, twice as long, spending every
      // earlier Try now, and the step waiting on the trial hears it at once.
      keys.length = 0;
      expect(
        yield* finish(yield* call, {
          error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
        }),
      ).toMatchObject({ e: { hold: { code: "cooldown", since: 60 * S, until: 1260 * S } } });
      expect(woke(keys, waiting)).toBe(true);
      expect(yield* probe("c", "https://example.org/c", { tryAt: 30 * S })).toMatchObject({
        _tag: "hold",
        hold: { until: 1260 * S },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* probe("c", "https://example.org/c", { tryAt: 61 * S })).toEqual({
        _tag: "started",
      });
      // It succeeded: the cooldown ends for every step on it, waking them.
      const c = yield* call;
      keys.length = 0;
      yield* finish(c, { ok: probed(c.link) });
      expect(woke(keys, held)).toBe(true);
      yield* TestClock.adjust("5 seconds");
      expect(yield* probe("d", "https://example.org/d")).toEqual({ _tag: "started" });
    }),
);

// A cooldown on example.org, a minute old, which Try now stamps after its
// start pass; the hold it ended its first step with.
const cooled = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    yield* h.probe("a", "https://example.org/a");
    const { e } = yield* h.finish(yield* h.call, {
      error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
    });
    yield* TestClock.adjust("1 minute");
    return e;
  });

// Bug: the trial was claimed only once the step had started, so two steps
// passing the gate at once both went out as the one trial.
it.effect("Try now's one trial is claimed as it passes the gate", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* cooled(h);
    const p = yield* h.pauseNext;
    const b = yield* Effect.forkChild(h.probe("b", "https://example.org/b", { tryAt: 30 * S }));
    yield* Deferred.await(p.entered);
    expect(yield* h.probe("c", "https://example.org/c", { tryAt: 30 * S })).toMatchObject({
      _tag: "hold",
      hold: { code: "after_trial" },
    });
    yield* Deferred.succeed(p.go, undefined);
    expect(yield* Fiber.join(b)).toEqual({ _tag: "started" });
  }),
);

it.effect("a trial a later hold stops is let go, for the next step Try now lets through", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.set.gentle = "off";
    // Two of the site's requests out, and a third Start now let past its cap.
    yield* h.probe("r1", "https://example.org/r1");
    const r1 = yield* h.call;
    yield* TestClock.adjust("1 second");
    yield* h.probe("r2", "https://example.org/r2");
    yield* h.call;
    yield* TestClock.adjust("1 second");
    yield* h.probe("r3", "https://example.org/r3", { extra: 1 });
    yield* h.call;
    const { e: cooldown } = yield* h.finish(r1, {
      error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
    });
    yield* TestClock.adjust("1 minute");
    // Past the cooldown as its trial, the request cap holds it: the trial
    // is let go, and the steps held on the cooldown woken.
    h.keys.length = 0;
    expect(yield* h.probe("b", "https://example.org/b", { tryAt: 30 * S })).toMatchObject({
      hold: { code: "pacing" },
    });
    expect(woke(h.keys, cooldown)).toBe(true);
    expect(yield* h.probe("c", "https://example.org/c", { tryAt: 30 * S })).toMatchObject({
      hold: { code: "pacing" },
    });
  }),
);

// Bug: a trial stopped by a pause freed the trial but woke no step, so
// the next one Try now let through waited for the cooldown's end.
it.effect("a trial stopped by a pause passes to the next step, waking it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const cooldown = yield* cooled(h);
    expect(yield* h.probe("b", "https://example.org/b", { tryAt: 30 * S })).toEqual({
      _tag: "started",
    });
    yield* h.call;
    h.keys.length = 0;
    yield* h.sites.stop(h.step("b", "probe"));
    expect(woke(h.keys, cooldown)).toBe(true);
    yield* TestClock.adjust("5 seconds");
    expect(yield* h.probe("c", "https://example.org/c", { tryAt: 30 * S })).toEqual({
      _tag: "started",
    });
  }),
);

it.effect("a site's request cap holds its requests past it, probes included", () =>
  Effect.gen(function* () {
    const { set, keys, probe, fetch, call, finish } = yield* setup;
    set.gentle = "off";
    yield* probe("a", "https://example.org/a");
    const a = yield* call;
    const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
      .fetchData;
    yield* TestClock.adjust("1 second");
    expect(yield* fetch("f", "example.org", data)).toEqual({ _tag: "started" });
    const f = yield* call;
    yield* TestClock.adjust("1 second");
    expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
    yield* TestClock.adjust("1 second");
    // Two at once, the default rule's cap: the third waits for one to end.
    const c = yield* probe("c", "https://example.org/c");
    expect(c).toMatchObject({
      _tag: "hold",
      hold: { code: "pacing", params: { site: "example.org" }, startNow: true },
    });
    expect(c._tag === "hold" && c.hold.until).toBeUndefined();
    // Another site has its own.
    expect(yield* probe("y", "https://youtu.be/aaaaaaaaaaa")).toEqual({ _tag: "started" });
    // Start now lifts the cap.
    expect(yield* probe("c", "https://example.org/c", { extra: 1 })).toEqual({
      _tag: "started",
    });
    yield* TestClock.adjust("1 second");
    expect(yield* probe("d", "https://example.org/d")).toMatchObject({ hold: { code: "pacing" } });
    yield* finish(f, { ok: [] });
    expect(keys).toContain(c._tag === "hold" ? c.hold.keys[0] : "");
    expect(yield* probe("d", "https://example.org/d")).toMatchObject({ hold: { code: "pacing" } });
  }),
);

// The queue's figure weighs a download by the size its site gave, which
// holds still; its downloader's estimate, from a bitrate or an approximate
// size, which it corrects as the pieces arrive, is kept marked as one, for the
// figure of a part or a whole download to show as an estimate (progress.ts).
it.effect(
  "a fetch's size is the one its site gave, or its downloader's estimate marked as one, and stays once the fetch ends until its task ends",
  () =>
    Effect.gen(function* () {
      const { sites, set, probe, fetch, call, finish, step } = yield* setup;
      set.gentle = "off";
      yield* probe("a", "https://example.org/a");
      const a = yield* call;
      const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
        .fetchData;
      yield* TestClock.adjust("1 second");
      yield* fetch("f", "example.org", data);
      const f = yield* call;
      const fetchStep = step("f", "fetch");
      yield* f.report.progress({ done: 3, total: 8, unit: "bytes", estimated: true });
      expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 8, estimate: true });
      // The download's own row shows the estimate as one.
      expect(sites.progressOf(fetchStep)).toEqual({
        done: 3,
        total: 8,
        unit: "bytes",
        estimate: true,
      });
      yield* f.report.progress({ done: 5, total: 10, unit: "bytes" });
      expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 10 });
      expect(sites.progressOf(fetchStep)).toEqual({ done: 5, total: 10, unit: "bytes" });
      // A later format that has only an estimate makes the whole size one.
      yield* f.report.progress({ done: 12, total: 30, unit: "bytes", estimated: true });
      expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 30, estimate: true });
      yield* f.report.progress({ done: 30, total: 30, unit: "bytes" });
      yield* finish(f, { ok: [] });
      // Its pass and delivery weigh by it.
      expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 30 });
      yield* sites.taskEnded("f");
      expect(sites.sizeOf(fetchStep)).toBeUndefined();
    }),
);

// A downloader's total covers the picks it fetches in one run: Tasks forgets
// it once a run fetches others, so it isn't read as the next run's.
it.effect("forgets a fetch's size until its next run says one", () =>
  Effect.gen(function* () {
    const { sites, set, probe, fetch, call, finish, step } = yield* setup;
    set.gentle = "off";
    yield* probe("a", "https://example.org/a");
    const a = yield* call;
    const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
      .fetchData;
    yield* TestClock.adjust("1 second");
    yield* fetch("f", "example.org", data);
    const first = yield* call;
    const fetchStep = step("f", "fetch");
    yield* first.report.progress({ done: 30, total: 30, unit: "bytes" });
    yield* finish(first, { ok: [] });
    expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 30 });
    sites.forgetSize(fetchStep);
    expect(sites.sizeOf(fetchStep)).toBeUndefined();
    yield* TestClock.adjust("1 second");
    yield* fetch("f", "example.org", data);
    const second = yield* call;
    yield* second.report.progress({ done: 2, total: 10, unit: "bytes" });
    expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 10 });
  }),
);

// Bug: an attempt that couldn't set up, here for a data folder it can't
// write, kept its slot and its unit of the site's request cap until the
// next start, so enough of them held the site on pacing for good.
it.effect("an attempt that can't set up ends failed and gives back what it took", () =>
  Effect.gen(function* () {
    const { set, dir, probe, call, end } = yield* setup;
    set.gentle = "off";
    fs.writeFileSync(path.join(dir, "tmp"), "");
    for (const task of ["a", "b"]) {
      yield* Effect.exit(probe(task, `https://example.org/${task}`));
      expect(yield* end).toMatchObject({ task, e: { _tag: "failed" } });
      yield* TestClock.adjust("1 second");
    }
    fs.rmSync(path.join(dir, "tmp"));
    // Two at once, the site's cap: neither failed attempt still counts.
    expect(yield* probe("c", "https://example.org/c")).toEqual({ _tag: "started" });
    yield* call;
    yield* TestClock.adjust("1 second");
    expect(yield* probe("d", "https://example.org/d")).toEqual({ _tag: "started" });
  }),
);

// Bug: data an older Arroxy's probe made failed its fetch for good,
// rather than being probed again as any stale data is.
it.effect("a fetch from data made by an older Arroxy or a downloader gone probes again", () =>
  Effect.gen(function* () {
    const { fetch, end } = yield* setup;
    const data: FetchData = {
      downloader: "fake",
      version: "4",
      route: "direct",
      identity: "anonymous",
      who: "[]",
      link: "https://example.org/a",
      data: {},
    };
    // Before version 4 the data named no link, which the manifest's check
    // reads.
    const { link: _, ...linkless } = data;
    const older = (version: string) => ({ ...linkless, version }) as unknown as FetchData;
    for (const old of [older("1"), older("2"), older("3"), { ...data, downloader: "gone" }]) {
      expect(yield* fetch("f", "example.org", old)).toEqual({ _tag: "ended" });
      expect(yield* end).toEqual({ task: "f", e: { _tag: "reprobe" } });
    }
  }),
);

// Bug: an attempt's scratch folder outlived a crash, and with sign-ins a
// cookie copy would have stayed in it.
it.effect("an attempt's scratch folder left by a crash is deleted at start", () =>
  Effect.gen(function* () {
    const { dir, sql, stamp } = yield* dataFolder;
    const left = path.join(dir, "tmp", "yt-dlp-a1b2c3");
    fs.mkdirSync(left, { recursive: true });
    fs.writeFileSync(path.join(left, "cookies.txt"), "");
    const settings = {
      routeTo: () => Effect.succeed<Route>({ _tag: "direct" }),
      gentle: Effect.succeed<Gentle>("off"),
      connections: Effect.succeed(undefined),
      siteKey: () => Effect.succeed(undefined),
    };
    yield* makeSites({
      rules,
      host: makeHost(() => Effect.void, undefined, { mounts: fixedMounts }),
      settings,
      onProgress: () => Effect.void,
      onNotice: () => Effect.void,
      onKey: () => Effect.void,
      dataFolder: dir,
      sql,
      stamp,
      signIns: noSignIns,
      engines: [],
    });
    expect(fs.existsSync(left)).toBe(false);
  }),
);

it.effect("spaces a site's request starts by its rule's floor, scaled by Gentle", () =>
  Effect.gen(function* () {
    // For Instagram's row: a yt-dlp that claims no link itself, since
    // Instagram's order names it for a post signed out.
    const { set, probe, call, finish } = yield* setupWith(undefined, (calls) => [
      fake(calls),
      { ...fake(calls), id: "yt-dlp", claims: () => "no" },
    ]);
    // Starts one, ends it, and answers what spacing the next one meets, a
    // probe of another item at the site: a fresh offer answers the same
    // item's at once.
    const next = (link: string, other = `${link}-next`) =>
      Effect.gen(function* () {
        expect(yield* probe(link, link)).toEqual({ _tag: "started" });
        const c = yield* call;
        yield* finish(c, { ok: probed(c.link) });
        const held = yield* probe(`${link}+`, other);
        return {
          wait: held._tag === "hold" ? (held.hold.until ?? 0) - held.hold.since : 0,
          tool: yield* c.run.spacing.get,
        };
      });
    // Unset ships as Balanced: three times the floor of a site with no rule.
    expect(yield* next("https://example.org/a")).toEqual({ wait: 3 * S, tool: 3000 });
    yield* TestClock.adjust("1 minute");
    set.gentle = "careful";
    expect(yield* next("https://example.org/b")).toEqual({ wait: 8 * S, tool: 8000 });
    yield* TestClock.adjust("1 minute");
    set.gentle = "off";
    expect(yield* next("https://example.org/c")).toEqual({ wait: 1 * S, tool: 1000 });
    yield* TestClock.adjust("1 minute");
    set.gentle = { _tag: "custom", factor: 2.5 };
    expect(yield* next("https://example.org/d")).toEqual({ wait: 2.5 * S, tool: 2500 });
    // YouTube's floor is old Arroxy's Off, 1–3 s, drawn per start.
    set.gentle = "balanced";
    const y = yield* next("https://youtu.be/aaaaaaaaaaa", "https://youtu.be/bbbbbbbbbbb");
    expect(y.tool).toBe(3000);
    expect(y.wait).toBeGreaterThanOrEqual(3 * S);
    expect(y.wait).toBeLessThanOrEqual(9 * S);
    // Bug: the gap drawn was fractional microseconds, so the hold's time
    // went out as no RFC 3339 time and a strict client refused the record.
    expect(Number.isInteger(y.wait)).toBe(true);
    // A Gentle change applies to the next start.
    yield* TestClock.adjust("1 minute");
    expect(yield* next("https://example.org/e")).toMatchObject({ wait: 3 * S });
    set.gentle = "off";
    expect(yield* probe("e+", "https://example.org/e-next")).toMatchObject({
      hold: { code: "pacing", until: 4 * 60 * S + 1 * S },
    });
    // Instagram's spacing replaces gallery-dl's own for it, 6–12 s
    // (1.32.20), so even Off never spaces Instagram's requests below its 6 s.
    const ig = yield* next(
      "https://www.instagram.com/p/C0deX_1/",
      "https://www.instagram.com/p/C0deX_2/",
    );
    expect(ig.tool).toBe(6000);
    expect(ig.wait).toBeGreaterThanOrEqual(6 * S);
    // The fixture site's rule spaces nothing, so journeys never wait on time.
    const fx = yield* next("https://fixture.test/item/abc");
    expect(fx).toEqual({ wait: 0, tool: undefined });
  }),
);

it.effect("passes download connections, capped by the site rule", () =>
  Effect.gen(function* () {
    const { set, probe, call, finish } = yield* setup;
    const connections = (link: string) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        expect(yield* probe(link, link)).toEqual({ _tag: "started" });
        const c = yield* call;
        yield* finish(c, { ok: probed(c.link) });
        return c.run.connections;
      });
    // Unset: each tool's own default.
    expect(yield* connections("https://example.org/a")).toBeUndefined();
    set.connections = 2;
    expect(yield* connections("https://example.org/b")).toBe(2);
    set.connections = 16;
    expect(yield* connections("https://example.org/c")).toBe(4);
    expect(yield* connections("https://youtu.be/aaaaaaaaaaa")).toBe(4);
  }),
);

it.effect("hands a fetch its share of the speed limit, fixed for the attempt; a probe none", () =>
  Effect.gen(function* () {
    const { probe, fetch, call, finish } = yield* setupWith({
      slots: { network: 4 },
      speedLimit: 1_000_000,
    });
    yield* probe("a", "https://example.org/a");
    const a = yield* call;
    expect(yield* a.run.rate.get).toBeUndefined();
    const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
      .fetchData;
    yield* TestClock.adjust("1 minute");
    yield* fetch("f", "example.org", data);
    expect(yield* (yield* call).run.rate.get).toBe(250_000);
  }),
);

// ---- The extras' steps.

// A tiny site behind a proxy, as SponsorBlock's API or a site's share
// links, since their requests go out on the route like any site request:
// each request takes the next answer the test queued.
const proxiedSite = Effect.acquireRelease(
  Effect.promise(async () => {
    // `raw`: bytes written as they are, in place of `body`'s JSON.
    type Answer = {
      readonly status: number;
      readonly body?: unknown;
      readonly raw?: Uint8Array;
      readonly headers?: { readonly [k: string]: string };
      // The connection is cut with no answer, as a network that blocks the site does.
      readonly cut?: true;
    };
    const answers: Array<Answer> = [];
    const asked: Array<string> = [];
    const agents: Array<string | undefined> = [];
    const cookies: Array<string | undefined> = [];
    // Each request's headers, as they arrived: names and values in turn.
    const heard: Array<ReadonlyArray<string>> = [];
    const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
      const u = new URL(req.url ?? "", "http://fixture.test");
      asked.push(`${u.host}${u.pathname}${u.search}`);
      agents.push(req.headers["user-agent"]);
      cookies.push(req.headers.cookie);
      heard.push(req.rawHeaders);
      const a = answers.shift() ?? { status: 500 };
      if (a.cut === true) return void req.socket.destroy();
      res.writeHead(a.status, { "content-type": "application/json", ...a.headers });
      res.end(a.raw ?? (a.body === undefined ? "" : JSON.stringify(a.body)));
    };
    const listen = (server: http.Server) =>
      new Promise<number>((resolve) =>
        server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port)),
      );
    const site = http.createServer(handle);
    const sitePort = await listen(site);
    const proxy = http.createServer(handle);
    proxy.on("connect", (_req, client: net.Socket, head) => {
      const up = net.connect(sitePort, "127.0.0.1", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      up.on("error", () => client.destroy());
      client.on("error", () => up.destroy());
    });
    const proxyPort = await listen(proxy);
    const close = (server: http.Server) =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    return {
      route: { _tag: "proxy", url: `http://127.0.0.1:${proxyPort}` } as const,
      answers,
      asked,
      agents,
      cookies,
      heard,
      close: () => Promise.all([close(site), close(proxy)]),
    };
  }),
  (api) => Effect.promise(api.close),
);
// A request's headers as a real Firefox's are compared: lowercased, in
// order, without those the connection adds (`Host`, `Connection`) and the
// user agent, whose platform and version are the capture's.
const firefoxSent = (raw: ReadonlyArray<string>) =>
  raw
    .flatMap((v, i) => (i % 2 === 0 ? [[v.toLowerCase(), raw[i + 1]!] as const] : []))
    .filter(([n]) => n !== "host" && n !== "connection" && n !== "user-agent");
// What Firefox sends opening a plain-http link, as these tests' sites are.
const firefoxNavigates = firefoxSent(firefoxRequests.requests.navigationInsecure.rawHeaders);
// `headers` with `cookie` where Firefox puts it in a navigation: after the
// header that precedes it in the capture's.
const withCookie = (headers: ReadonlyArray<readonly [string, string]>, cookie: string) => {
  const sent = firefoxSent(firefoxRequests.requests.navigationWithCookie.rawHeaders);
  const before = sent[sent.findIndex(([n]) => n === "cookie") - 1]![0];
  return headers.toSpliced(headers.findIndex(([n]) => n === before) + 1, 0, ["cookie", cookie]);
};
const video = { site: "fixture", id: "video" };
const categories = ["sponsor", "selfpromo"];

it.effect("SponsorBlock covers the sites whose rules name it", () =>
  Effect.sync(() => {
    expect(rules.sponsorBlockCovers("youtube")).toBe(true);
    expect(rules.sponsorBlockCovers("fixture")).toBe(true);
    expect(rules.sponsorBlockCovers("example.org")).toBe(false);
  }),
);

// yt-dlp's rule: a segment SponsorBlock's users timed on a video of
// another length (an older cut of it) is off, unless the lengths are
// under 5 s and 5% of the segment apart; a whole-video label is no cut.
it.effect("drops segments timed on another cut of the video, and whole-video labels", () =>
  Effect.gen(function* () {
    const { sites, set, step, onEnd, end } = yield* setup;
    const api = yield* proxiedSite;
    set.route = api.route;
    api.answers.push({
      status: 200,
      body: [
        { segment: [10, 20], category: "sponsor", actionType: "skip", videoDuration: 300.4 },
        { segment: [30, 40], category: "sponsor", actionType: "skip", videoDuration: 290 },
        { segment: [50, 150], category: "sponsor", actionType: "skip", videoDuration: 296 },
        { segment: [160, 165], category: "sponsor", actionType: "skip", videoDuration: 296 },
        { segment: [170, 175], category: "sponsor", actionType: "skip", videoDuration: 0 },
        { segment: [0, 0], category: "sponsor", actionType: "skip", videoDuration: 300 },
      ],
    });
    yield* sites.segments(
      step("v", "fetch"),
      { ...video, duration: 300_000 },
      categories,
      onEnd("v"),
    );
    expect(yield* end).toEqual({
      task: "v",
      e: {
        _tag: "done",
        value: {
          segments: [
            { start: 10_000, end: 20_000, category: "sponsor" },
            { start: 50_000, end: 150_000, category: "sponsor" },
            { start: 170_000, end: 175_000, category: "sponsor" },
          ],
        },
      },
    });
  }),
);

it.effect(
  "gets SponsorBlock's segments on the route, in a probe slot, under the key of the host that answers",
  () =>
    Effect.gen(function* () {
      const { sites, set, keys, step, onEnd, end } = yield* setup;
      const api = yield* proxiedSite;
      set.route = api.route;
      api.answers.push({
        status: 200,
        body: [
          { segment: [61.5, 70], category: "selfpromo", actionType: "skip" },
          { segment: [1, 10.25], category: "sponsor", actionType: "skip" },
          // Not a skip, or not asked: left out.
          { segment: [20, 30], category: "sponsor", actionType: "mute" },
          { segment: [40, 50], category: "intro", actionType: "skip" },
        ],
      });
      expect(yield* sites.segments(step("v", "fetch"), video, categories, onEnd("v"))).toEqual({
        _tag: "started",
      });
      expect(yield* end).toEqual({
        task: "v",
        e: {
          _tag: "done",
          value: {
            segments: [
              { start: 1000, end: 10_250, category: "sponsor" },
              { start: 61_500, end: 70_000, category: "selfpromo" },
            ],
          },
        },
      });
      expect(api.asked).toEqual([
        `fixture.test/sponsorblock/skipSegments?videoID=video&categories=${encodeURIComponent(JSON.stringify(categories))}`,
      ]);
      expect(keys).toEqual(expect.arrayContaining([slotKey("probe"), "pacing:fixture"]));
      expect(keys).not.toContain(slotKey("network"));
    }),
);

it.effect("ends with none when SponsorBlock has none yet, or covers no such site", () =>
  Effect.gen(function* () {
    const { sites, set, step, onEnd, end } = yield* setup;
    const api = yield* proxiedSite;
    set.route = api.route;
    api.answers.push({ status: 404 }, { status: 200, body: [] });
    for (const task of ["a", "b"]) {
      yield* TestClock.adjust("1 minute");
      yield* sites.segments(step(task, "fetch"), video, categories, onEnd(task));
      expect(yield* end).toEqual({
        task,
        e: { _tag: "done", value: { segments: [], none: "none_yet" } },
      });
    }
    expect(
      yield* sites.segments(
        step("c", "fetch"),
        { site: "example.org", id: "/x" },
        categories,
        onEnd("c"),
      ),
    ).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "c", e: { _tag: "done", value: { segments: [] } } });
  }),
);

// SponsorBlock's API that answers nothing holds as any site that doesn't,
// within the same bound as any outage.
it.effect(
  "SponsorBlock's API that gets no answer twice in a row holds no_answer, never past an outage's 15 minutes",
  () =>
    Effect.gen(function* () {
      const { sites, set, step, onEnd, end } = yield* setup;
      const api = yield* proxiedSite;
      set.route = api.route;
      const segments = (task: string) =>
        sites.segments(step(task, "fetch"), video, categories, onEnd(task));
      api.answers.push({ status: 0, cut: true }, { status: 0, cut: true });
      yield* segments("v");
      expect(yield* end).toMatchObject({
        task: "v",
        e: { _tag: "hold", hold: { code: "backoff", until: 5 * S } },
      });
      yield* TestClock.adjust("14 minutes");
      yield* TestClock.adjust("50 seconds");
      yield* segments("v");
      expect(yield* end).toMatchObject({
        task: "v",
        e: {
          _tag: "hold",
          hold: { code: "no_answer", params: { site: "fixture" }, until: 15 * 60 * S },
        },
      });
    }),
);

it.effect("holds an outage for up to 15 minutes, then ends with none", () =>
  Effect.gen(function* () {
    const { sites, set, probe, step, onEnd, end } = yield* setup;
    const api = yield* proxiedSite;
    set.route = api.route;
    const segments = (task: string) =>
      sites.segments(step(task, "fetch"), video, categories, onEnd(task));
    api.answers.push({ status: 503 });
    yield* segments("v");
    expect(yield* end).toMatchObject({
      task: "v",
      e: {
        _tag: "hold",
        hold: { code: "backoff", params: { site: "fixture" }, until: 5 * S },
      },
    });
    yield* TestClock.adjust("14 minutes");
    // SponsorBlock's limit holds every segments step, never past the wait.
    api.answers.push({ status: 429, headers: { "retry-after": "3600" } });
    yield* segments("v");
    expect(yield* end).toMatchObject({
      task: "v",
      e: {
        _tag: "hold",
        hold: { code: "cooldown", params: { site: "fixture" }, until: 15 * 60 * S },
      },
    });
    // Another step's wait starts when it first meets the outage.
    expect(yield* segments("w")).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", until: (14 + 15) * 60 * S },
    });
    // The site's own requests go on.
    expect(yield* probe("y", "https://youtu.be/aaaaaaaaaaa")).toEqual({ _tag: "started" });
    yield* TestClock.adjust("1 minute");
    expect(yield* segments("v")).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({
      task: "v",
      e: { _tag: "done", value: { segments: [], none: "unreachable" } },
    });
    expect(api.asked).toHaveLength(2);
  }),
);

it.effect("fetches an extra as its own request, which a cooldown may hold apart", () =>
  Effect.gen(function* () {
    const { sites, probe, call, finish, step, onEnd } = yield* setup;
    yield* probe("a", "https://youtu.be/aaaaaaaaaaa");
    const a = yield* call;
    const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
      .fetchData;
    const fetch = (task: string, request?: "subtitles" | "thumbnail", range?: Range) =>
      sites.fetch(step(task, "fetch"), "youtube", data, [], "", onEnd(task), 0, undefined, {
        ...(request === undefined ? {} : { request }),
        ...(range === undefined ? {} : { range }),
      });
    yield* TestClock.adjust("1 minute");
    expect(yield* fetch("s", "subtitles")).toEqual({ _tag: "started" });
    expect(
      yield* finish(yield* call, {
        error: failing({ _tag: "cooldown", on: { request: "subtitles" } }),
      }),
    ).toMatchObject({ task: "s", e: { _tag: "hold", hold: { code: "cooldown" } } });
    yield* TestClock.adjust("1 minute");
    // YouTube's subtitles wait; the media and the thumbnail go on.
    expect(yield* fetch("t", "subtitles")).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown", params: { site: "youtube" } },
    });
    expect(yield* fetch("m", undefined, { from: 30_000, to: 60_000 })).toEqual({
      _tag: "started",
    });
    const m = yield* call;
    expect(m.range).toEqual({ from: 30_000, to: 60_000 });
    yield* finish(m, { ok: [] });
    yield* TestClock.adjust("1 minute");
    expect(yield* fetch("th", "thumbnail")).toEqual({ _tag: "started" });
  }),
);

// ---- Fresh offers (sites.ts, "Fresh offers"), against the fixture site through the fixture downloader:
// what the site was asked is what it served.

// The fixture site for one test, serving `items`, reached through its proxy.
const fixtureSiteOf = (
  items: ReadonlyArray<fixtureSite.Item>,
  lists: ReadonlyArray<fixtureSite.List> = [],
) =>
  Effect.acquireRelease(
    Effect.promise(() => fixtureSite.start(items, { lists })),
    (site) => Effect.promise(site.close),
  );
const viaProxy = (site: fixtureSite.Site): Route => ({ _tag: "proxy", url: site.proxy });
// How many times the site served an item's info, which only a probe asks for.
const asked = (site: fixtureSite.Site, id: string) =>
  site.requests.filter((r) => r === `GET /item/${id}`).length;
// The fixture downloader with what its probes learn changed by `change`,
// for what it can't report itself: data that goes stale, or a list.
const fixtureWith = (change: (p: Learned) => Effect.Effect<Learned>): Downloader => ({
  ...fixture,
  open: (o) =>
    Effect.map(fixture.open(o), (inst): Instance => ({
      ...inst,
      probe: (x) =>
        Effect.flatMap(inst.probe(x), (p): Effect.Effect<Probe> =>
          p._tag === "probed"
            ? Effect.map(change(p.probed), (probed) => ({ ...p, probed }))
            : Effect.succeed(p),
        ),
    })),
});

// A proxy address with no scheme, as a user may type it or old Arroxy's
// settings carry it, downloads through that proxy.  (The fixture's
// downloader takes no SOCKS route; Host's own requests test those forms.)
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["127.0.0.1:<port>", "localhost:<port>"])(
  "downloads through a proxy typed as %s",
  (form) =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([fixtureSite.item("one")]);
      const { set, probe, end } = yield* setupWith(undefined, [fixture]);
      const port = new URL(site.proxy).port;
      set.route = { _tag: "proxy", url: form.replace("<port>", String(port)) };
      expect(yield* probe("a", fixtureSite.link("one"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
      // Only the proxy knows the fixture site's name: it went through it.
      expect(asked(site, "one")).toBe(1);
    }),
);

// A SOCKS address as old Arroxy's settings carry it, or as typed, reaches
// a downloader that takes SOCKS in a form its tools read (`socks://`,
// which yt-dlp and gallery-dl don't, as `socks5h://`), and the core's own
// requests for that downloader go through the same proxy, which resolves
// the name.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["socks5h", "socks5h"],
  ["socks", "socks5h"],
] as const)(
  "a downloader runs on a proxy typed as %s://, given it as %s://, its requests going through it",
  ([typed, given]) =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([fixtureSite.item("one")]);
      const { set, probe, call, end } = yield* setup;
      const socks = yield* socksProxy(site.proxy);
      set.route = { _tag: "proxy", url: `${typed}://127.0.0.1:${socks.port}` };
      expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      // The downloader is called, rather than the task ending.
      const first = yield* Effect.raceFirst(
        Effect.map(call, (c) => ({ c })),
        Effect.map(end, (ended) => ({ ended })),
      );
      expect(first).toMatchObject({
        c: { route: { _tag: "proxy", url: `${given}://127.0.0.1:${socks.port}` } },
      });
      const { c } = first as { c: Call };
      const res = yield* c.run.http.execute(HttpClientRequest.get(fixtureSite.link("one")));
      expect(res.status).toBe(200);
      expect(socks.targets).toEqual(["fixture.test:80"]);
    }).pipe(Effect.scoped),
);

it.effect("a second probe of an item, from another task, asks the site nothing", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([fixtureSite.item("one"), fixtureSite.item("two")]);
    const { set, probe, end } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(site);
    expect(yield* probe("a", fixtureSite.link("one"))).toEqual({ _tag: "started" });
    const first = yield* end;
    expect(first).toMatchObject({ task: "a", e: { _tag: "done" } });
    // Answered at once, with the same offer and data the fetch starts from.
    expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "b", e: first.e });
    expect(asked(site, "one")).toBe(1);
  }),
);

// An offer a signed-in probe was shown answers a later signed-in probe
// only while the sign-in is the same one: another account's may see the
// item otherwise, so a sign-in replaced by another's asks the site again.
it.effect(
  "a signed-in probe's fresh offer answers another probe of the same sign-in, and not one after the sign-in is replaced by another account's",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([fixtureSite.item("one")]);
      const { set, probe, end, push, signInSettings } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      signInSettings.use = "always";
      const account = (value: string) =>
        push("fixture", [{ name: "fixture_session", value, domain: "fixture.test", path: "/" }]);
      yield* account("ann");
      expect(yield* probe("a", fixtureSite.link("one"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
      expect(yield* end).toMatchObject({ task: "b", e: { _tag: "done" } });
      expect(asked(site, "one")).toBe(1);
      yield* account("bob");
      expect(yield* probe("c", fixtureSite.link("one"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({ task: "c", e: { _tag: "done" } });
      expect(asked(site, "one")).toBe(2);
    }),
);

it.effect("a fresh offer answers at once through a cooldown at its site", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([fixtureSite.item("one"), fixtureSite.item("two")]);
    const { set, probe, end } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(site);
    yield* probe("a", fixtureSite.link("one"));
    const first = yield* end;
    site.rateLimit(true, 600);
    yield* probe("b", fixtureSite.link("two"));
    expect(yield* end).toMatchObject({
      task: "b",
      e: { _tag: "hold", hold: { code: "cooldown" } },
    });
    // No request goes out, so nothing the site said holds it.
    expect(yield* probe("c", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "c", e: first.e });
    expect(asked(site, "one")).toBe(1);
  }),
);

it.effect("a probe by another link that names the same item is answered too", () =>
  Effect.gen(function* () {
    const { probe, call, finish, end } = yield* setup;
    yield* probe("a", "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    const a = yield* call;
    const first = yield* finish(a, { ok: probed(a.link) });
    expect(yield* probe("b", "https://youtu.be/aaaaaaaaaaa")).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "b", e: first.e });
    // Another item at the site still goes out, once its spacing allows.
    yield* TestClock.adjust("1 minute");
    expect(yield* probe("c", "https://youtu.be/bbbbbbbbbbb")).toEqual({ _tag: "started" });
  }),
);

it.effect("a probe once the downloader's data went stale asks the site again", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([fixtureSite.item("one")]);
    // Its data stops being fetchable a minute after each probe.
    const staling = fixtureWith((p) =>
      Effect.map(now, (at) => ({ ...p, staleAt: rfc3339(at + 60 * S) })),
    );
    const { set, probe, end } = yield* setupWith(undefined, [staling]);
    set.route = viaProxy(site);
    yield* probe("a", fixtureSite.link("one"));
    expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
    yield* TestClock.adjust("59 seconds");
    expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
    yield* end;
    expect(asked(site, "one")).toBe(1);
    // Stale from when the downloader said.
    yield* TestClock.adjust("1 second");
    expect(yield* probe("c", fixtureSite.link("one"))).toEqual({ _tag: "started" });
    const again = yield* end;
    expect(again).toMatchObject({
      task: "c",
      e: { _tag: "done", value: { fetchData: { staleAt: rfc3339(120 * S) } } },
    });
    expect(asked(site, "one")).toBe(2);
    // What it learned again answers the next.
    expect(yield* probe("d", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "d", e: again.e });
  }),
);

// gallery-dl's data never goes stale by itself, so its offers kept
// answering for as long as the daemon ran; a post changed since was never
// seen.
it.effect("a fresh offer answers other probes for an hour at most, whatever its data says", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([fixtureSite.item("one")]);
    const { set, probe, end } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(site);
    yield* probe("a", fixtureSite.link("one"));
    const first = yield* end;
    expect(first).toMatchObject({ task: "a", e: { _tag: "done" } });
    expect(first.e).not.toHaveProperty("value.fetchData.staleAt");
    yield* TestClock.adjust("59 minutes");
    expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "b", e: first.e });
    expect(asked(site, "one")).toBe(1);
    yield* TestClock.adjust("1 minute");
    expect(yield* probe("c", fixtureSite.link("one"))).toEqual({ _tag: "started" });
    expect(yield* end).toMatchObject({ task: "c", e: { _tag: "done" } });
    expect(asked(site, "one")).toBe(2);
  }),
);

// Bug: a fetch whose data the site refused as stale left the item's fresh
// offer kept, so the probe it asked for was answered from that same data,
// and the fetch failed again, until the data went stale by time.
it.effect("a fetch that asks for a fresh probe drops the item's fresh offers, on every route", () =>
  Effect.gen(function* () {
    const { set, probe, fetch, call, finish } = yield* setup;
    const proxy: Route = { _tag: "proxy", url: "http://127.0.0.1:9" };
    yield* probe("a", "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    const a = yield* call;
    const first = yield* finish(a, { ok: probed(a.link) });
    const data = (first.e as { readonly value: Probed }).value.fetchData;
    // The same item probed on another route too, kept under a key of its own.
    set.route = proxy;
    yield* TestClock.adjust("1 minute");
    yield* probe("p", "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    yield* finish(yield* call, { ok: probed(a.link) });
    set.route = { _tag: "direct" };
    yield* TestClock.adjust("1 minute");
    yield* fetch("a", "youtube", data);
    const f = yield* call;
    expect(yield* finish(f, { error: failing({ _tag: "reprobe" }) })).toMatchObject({
      e: { _tag: "reprobe" },
    });
    yield* TestClock.adjust("1 minute");
    // Another link to the same item asks the site too, on either route.
    expect(yield* probe("b", "https://youtu.be/aaaaaaaaaaa")).toEqual({ _tag: "started" });
    set.route = proxy;
    yield* TestClock.adjust("1 minute");
    expect(yield* probe("q", "https://youtu.be/aaaaaaaaaaa")).toEqual({ _tag: "started" });
  }),
);

it.effect("a probe on another route asks again; back on the first, its offer answers", () =>
  Effect.gen(function* () {
    // Two proxies are two routes, each reaching a site of its own.
    const first = yield* fixtureSiteOf([fixtureSite.item("one")]);
    const second = yield* fixtureSiteOf([fixtureSite.item("one")]);
    const { set, probe, end } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(first);
    yield* probe("a", fixtureSite.link("one"));
    const onFirst = yield* end;
    set.route = viaProxy(second);
    expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "started" });
    expect(yield* end).toMatchObject({ task: "b", e: { _tag: "done" } });
    expect([asked(first, "one"), asked(second, "one")]).toEqual([1, 1]);
    set.route = viaProxy(first);
    expect(yield* probe("c", fixtureSite.link("one"))).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "c", e: onFirst.e });
    expect([asked(first, "one"), asked(second, "one")]).toEqual([1, 1]);
  }),
);

it.effect("a probe of an item whose probe runs holds, with no slot, and its end answers it", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([
      { ...fixtureSite.item("lead"), probeStalls: true },
      { ...fixtureSite.item("other"), probeStalls: true },
    ]);
    const { set, keys, probe, end } = yield* setupWith({ slots: { probe: 2 } }, [fixture]);
    set.route = viaProxy(site);
    expect(yield* probe("a", fixtureSite.link("lead"))).toEqual({ _tag: "started" });
    yield* Effect.promise(() => site.held("lead"));
    const b = yield* probe("b", fixtureSite.link("lead"));
    // It says why it waits, and lifts on the first probe's end, not at a time.
    expect(b).toMatchObject({
      _tag: "hold",
      hold: { code: "looking_up", params: { site: "fixture" } },
    });
    expect(b._tag === "hold" && b.hold.until).toBeUndefined();
    // The second of the two probe slots is still free.
    expect(yield* probe("c", fixtureSite.link("other"))).toEqual({ _tag: "started" });
    expect(woke(keys, b)).toBe(false);
    site.release("lead");
    const led = yield* end;
    expect(led).toMatchObject({ task: "a", e: { _tag: "done" } });
    expect(woke(keys, b)).toBe(true);
    expect(yield* probe("b", fixtureSite.link("lead"))).toEqual({ _tag: "ended" });
    expect(yield* end).toEqual({ task: "b", e: led.e });
    expect(asked(site, "lead")).toBe(1);
    site.release("other");
    expect(yield* end).toMatchObject({ task: "c", e: { _tag: "done" } });
  }),
);

it.effect("a probe held on another whose probe is stopped runs itself", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([{ ...fixtureSite.item("cut"), probeStalls: true }]);
    const { sites, set, keys, probe, end, step } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(site);
    yield* probe("a", fixtureSite.link("cut"));
    yield* Effect.promise(() => site.held("cut"));
    const b = yield* probe("b", fixtureSite.link("cut"));
    expect(b).toMatchObject({ _tag: "hold" });
    // A pause stops the first; it reports no end, but wakes the held one.
    yield* sites.stop(step("a", "probe"));
    expect(woke(keys, b)).toBe(true);
    expect(yield* probe("b", fixtureSite.link("cut"))).toEqual({ _tag: "started" });
    site.release("cut");
    expect(yield* end).toMatchObject({ task: "b", e: { _tag: "done" } });
    expect(asked(site, "cut")).toBe(2);
  }),
);

it.effect("a list's own offer answers no later probe", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([fixtureSite.item("listed")]);
    const listing = fixtureWith((p) =>
      Effect.succeed({
        ...p,
        offer: { ...p.offer, list: { link: p.offer.link, kind: "playlist", newestFirst: false } },
      }),
    );
    const { set, probe, end } = yield* setupWith(undefined, [listing]);
    set.route = viaProxy(site);
    yield* probe("a", fixtureSite.link("listed"));
    expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
    expect(yield* probe("b", fixtureSite.link("listed"))).toEqual({ _tag: "started" });
    expect(yield* end).toMatchObject({ task: "b", e: { _tag: "done" } });
    expect(asked(site, "listed")).toBe(2);
  }),
);

// Bug: a post probed for its own parts alone, as its list's own
// task re-probes it, gave an offer that answered a later add of the whole
// post, which then planned its images alone and lost its videos.
it.effect(
  "an item's offer from a probe without a walk answers no probe with one; one from a walk answers both",
  () =>
    Effect.gen(function* () {
      const { probe, call, end, finish } = yield* setup;
      const link = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      yield* probe("a", link);
      yield* finish(yield* call, { ok: probed(link) });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      // A walk may find the link holds more than its own parts: it asks the site.
      expect(yield* probe("b", link, { walk: walkOf([]).walk })).toEqual({ _tag: "started" });
      yield* finish(yield* call, { ok: probed(link) });
      // What the walk found it to be answers either.
      expect(yield* probe("c", link, { walk: walkOf([]).walk })).toEqual({ _tag: "ended" });
      expect(yield* end).toMatchObject({ task: "c", e: { _tag: "done" } });
      expect(yield* probe("d", link)).toEqual({ _tag: "ended" });
      expect(yield* end).toMatchObject({ task: "d", e: { _tag: "done" } });
    }),
);

it.effect("a probe held on another whose probe failed runs itself", () =>
  Effect.gen(function* () {
    const { keys, probe, call, finish } = yield* setup;
    yield* probe("a", "https://example.org/a");
    const a = yield* call;
    const b = yield* probe("b", "https://example.org/a");
    expect(b).toMatchObject({ _tag: "hold" });
    expect(yield* finish(a, { error: failing({ _tag: "final" }) })).toMatchObject({
      task: "a",
      e: { _tag: "failed" },
    });
    expect(woke(keys, b)).toBe(true);
    yield* TestClock.adjust("1 minute");
    expect(yield* probe("b", "https://example.org/a")).toEqual({ _tag: "started" });
    expect((yield* call).link).toBe("https://example.org/a");
  }),
);

it.effect("a probe that is held before it starts holds no other probe of its item", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([
      { ...fixtureSite.item("busy"), probeStalls: true },
      fixtureSite.item("one"),
    ]);
    const { set, probe, end } = yield* setupWith({ slots: { probe: 1 } }, [fixture]);
    set.route = viaProxy(site);
    yield* probe("x", fixtureSite.link("busy"));
    yield* Effect.promise(() => site.held("busy"));
    // Both wait for the one probe slot, neither for the other: a task
    // cancelled while held never strands the other.
    expect(yield* probe("a", fixtureSite.link("one"))).toMatchObject({
      _tag: "hold",
      hold: { code: "slot" },
    });
    expect(yield* probe("b", fixtureSite.link("one"))).toMatchObject({
      _tag: "hold",
      hold: { code: "slot" },
    });
    site.release("busy");
    expect(yield* end).toMatchObject({ task: "x", e: { _tag: "done" } });
    expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "started" });
    expect(yield* end).toMatchObject({ task: "b", e: { _tag: "done" } });
  }),
);

it.effect("a probe held on another wakes on the route changing, and runs on the new one", () =>
  Effect.gen(function* () {
    const first = yield* fixtureSiteOf([{ ...fixtureSite.item("slow"), probeStalls: true }]);
    const second = yield* fixtureSiteOf([fixtureSite.item("slow")]);
    const { sites, set, keys, probe, end } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(first);
    yield* probe("a", fixtureSite.link("slow"));
    yield* Effect.promise(() => first.held("slow"));
    const b = yield* probe("b", fixtureSite.link("slow"));
    expect(b).toMatchObject({ _tag: "hold" });
    set.route = viaProxy(second);
    yield* sites.routeChanged;
    expect(woke(keys, b)).toBe(true);
    // The first probe asks on the old route, which doesn't answer this one.
    expect(yield* probe("b", fixtureSite.link("slow"))).toEqual({ _tag: "started" });
    expect(yield* end).toMatchObject({ task: "b", e: { _tag: "done" } });
    expect(asked(second, "slow")).toBe(1);
    first.release("slow");
    expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
  }),
);

// What Arroxy can't download yet, and a link its downloader found nothing
// at, as yt-dlp's catch-all says "Unsupported URL" of a page with no media,
// is its own failure, which says so, not a downloader's error with its raw
// output.
it.effect("a downloader's not-supported-yet or found-nothing error is that failure", () =>
  Effect.gen(function* () {
    const { probe, call, finish } = yield* setup;
    for (const [task, error, code] of [
      ["a", { code: "live_not_supported_yet", class: { _tag: "final" } }, "live_not_supported_yet"],
      [
        "c",
        { code: "unsupported_url", class: { _tag: "downloader", why: "no_reader" } },
        "unsupported_link",
      ],
      // Reddit's block of a list it refuses to every account: no anonymous try.
      ["d", { code: "reddit_list_refused", class: { _tag: "final" } }, "reddit_list_refused"],
    ] as const) {
      yield* probe(task, `https://example.org/${task}`);
      expect(
        yield* finish(yield* call, { error: { _tag: "engine_error", ...error } }),
      ).toMatchObject({ e: { _tag: "failed", failure: { code, params: {} } } });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
    }
  }),
);

// A block the site gave a reason for, which no other identity passes, ends
// with that reason and the site, not as the downloader's own failure.
it.effect(
  "a country's block, a rights holder's block, DRM or formats sent only in a form the downloader can't read is that failure, naming the site",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      for (const [task, code] of [
        ["a", "geo_restricted"],
        ["b", "blocked_in_country"],
        ["c", "drm"],
        ["d", "streamed_only"],
      ] as const) {
        yield* probe(task, `https://example.org/${task}`);
        expect(
          yield* finish(yield* call, {
            error: { _tag: "engine_error", code, class: { _tag: "final" } },
          }),
        ).toMatchObject({
          e: { _tag: "failed", failure: { code, params: { site: "example.org" } } },
        });
        yield* TestClock.adjust("1 minute"); // past the site's spacing
      }
    }),
);

// A post its downloader read with no file, or only files Arroxy can make
// nothing of, is that downloader's answer, which leaves the others and the
// sign-in their turns; where none of them reads it, the failure says what
// was found, the files left out named.
it.effect(
  "a post with no file, or only files its downloader can make nothing of, that no sign-in reads either fails saying so, naming them and how many",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* signedInAt(h, "example.org");
      for (const [task, params] of [
        ["a", { names: "a.mp3, b.psd", count: 2 }],
        ["b", undefined],
      ] as const) {
        yield* h.probe(task, `https://example.org/${task}`);
        expect(
          yield* h.finish(yield* h.call, {
            error: {
              _tag: "engine_error",
              code: params === undefined ? "no_files" : "files_unsupported",
              class: { _tag: "downloader", why: "nothing" },
              ...(params === undefined ? {} : { params }),
            },
          }),
        ).toMatchObject({
          e: {
            _tag: "failed",
            failure:
              params === undefined
                ? { code: "no_files", params: {} }
                : { code: "files_unsupported", params },
          },
        });
        yield* TestClock.adjust("1 minute"); // past the site's spacing
      }
    }),
);

// Which downloader a probe goes to (ARCHITECTURE.md, Engines, "The
// resolver inside Sites"): on a gallery site, gallery-dl for what the site
// names as a post or a gallery, whatever the others claim, and the site's
// video downloader for every other link, but one another downloader claims
// as its own; where no rule names them, a specific claim before a
// catch-all.
it.effect(
  "a site's rule sends its posts and galleries to its lister and its other links to its video downloader; elsewhere the claims do",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const ytd = yield* Queue.unbounded<Call>();
      const host = (l: string) => new URL(l).hostname.replace(/^www\./, "");
      // The video downloader first, and claiming Imgur's albums
      // specifically, so only Imgur's rule gives gallery-dl its posts;
      // gallery-dl claims only direct links to images, as the real one does.
      const h = yield* setupWith(undefined, [
        {
          ...fake(ytd),
          id: "yt-dlp",
          claims: (l) =>
            host(l) === "imgur.com" && new URL(l).pathname.startsWith("/a/") ? "yes" : "catch_all",
        },
        {
          ...fake(gdl),
          id: "gallery-dl",
          claims: (l) => (new URL(l).pathname.endsWith(".jpg") ? "yes" : "no"),
        },
      ]);
      const to = (task: string, link: string) =>
        Effect.gen(function* () {
          expect(yield* h.probe(task, link)).toEqual({ _tag: "started" });
          // The downloader the attempt calls, then whether the other was
          // called too.
          const first = yield* Effect.raceFirst(
            Effect.map(Queue.take(gdl), (c) => ({ c, by: "gallery-dl" as const })),
            Effect.map(Queue.take(ytd), (c) => ({ c, by: "yt-dlp" as const })),
          );
          yield* h.finish(first.c, { ok: probed(link) });
          yield* TestClock.adjust("1 minute"); // past each site's spacing
          const other = yield* Queue.size(first.by === "gallery-dl" ? ytd : gdl);
          return other === 0 ? first.by : "both";
        });
      // Reddit's home feed, the account's own, goes out only as its sign-in.
      yield* h.push("reddit", [
        { name: "reddit_session", value: "v", domain: ".reddit.com", path: "/" },
      ]);
      // Every gallery site's posts and lists, one link per item.
      const seen = new Set<string>();
      const links = [...galleryPosts, ...galleryLists, ...accountPages].flatMap(([link, key]) => {
        const k = typeof key === "object" && key !== null ? `${key.site}/${key.id}` : link;
        if (seen.has(k)) return [];
        seen.add(k);
        return [link];
      });
      // Signed out, Instagram's order gives its posts to yt-dlp
      // (`testOrders`).
      const listerOf = (link: string) => {
        const r = rules.recognize(link);
        return r._tag === "link" && r.site === "instagram" && r.names !== "list"
          ? "yt-dlp"
          : "gallery-dl";
      };
      for (const [i, link] of links.entries())
        expect([link, yield* to(`gp${i}`, link)]).toEqual([link, listerOf(link)]);
      // A link X, Reddit or Bluesky names as no post or gallery goes to
      // its video downloader (see docs/adr/0010-items-keyed-by-site-id.md); on the other sites every link is a
      // post or a list (see docs/adr/0010-items-keyed-by-site-id.md). X's Space and broadcast and Reddit's video
      // host are shaped as yt-dlp 2026.10.26's extractors match them;
      // Bluesky's settings is a hand-written page that gallery-dl walks
      // nothing at.
      for (const [i, link] of [
        "https://x.com/i/spaces/1OdKrBnaEPXKX",
        "https://x.com/i/broadcasts/1yNGaNBkqXYKj",
        "https://v.redd.it/abc123xyz",
        "https://bsky.app/settings",
      ].entries())
        expect([link, yield* to(`o${i}`, link)]).toEqual([link, "yt-dlp"]);
      // Imgur's rule names gallery-dl for its posts, past yt-dlp's specific claim.
      expect(yield* to("f", "https://imgur.com/a/AbC")).toBe("gallery-dl");
      // No rule on YouTube: the catch-all takes it, as gallery-dl claims nothing there.
      expect(yield* to("g", "https://www.youtube.com/watch?v=aaaaaaaaaaa")).toBe("yt-dlp");
      // A direct link to an image on a host no rule knows: gallery-dl's own claim.
      expect(yield* to("j", "https://example.org/photo.jpg")).toBe("gallery-dl");
    }),
);

// The ladder (ARCHITECTURE.md, Engines, "The resolver inside Sites"): on a
// link no site rule routes, a downloader that may read it (`maybe`) is
// tried before the catch-all; "can't read this" passes the link on at once,
// and any real refusal stops.  gallery-dl here claims every web link as a
// `maybe`, as the real one does, and yt-dlp is the catch-all.
const ladderSetup = Effect.gen(function* () {
  const gdl = yield* Queue.unbounded<Call>();
  const ytd = yield* Queue.unbounded<Call>();
  const h = yield* setupWith(undefined, [
    { ...fake(gdl), id: "gallery-dl", claims: () => "maybe", ownKeys: ["tumblr"] },
    { ...fake(ytd), id: "yt-dlp", claims: () => "catch_all" },
  ]);
  return {
    ...h,
    gdl: Queue.take(gdl),
    ytd: Queue.take(ytd),
    asked: [Queue.size(gdl), Queue.size(ytd)] as const,
  };
});
const cannotRead = failing({ _tag: "downloader", why: "no_reader" });
const servedBy = (e: unknown) =>
  (e as { e: { value: { fetchData: { downloader: string } } } }).e.value.fetchData.downloader;

// gallery-dl reads a post and finds no file, as at a TikTok post while
// TikTok's challenge gives it nothing, which yt-dlp then reads: its answer
// leaves the next downloader its turn.  Where none reads the post, signed
// in too, the failure says what gallery-dl found, though yt-dlp answered
// last.
it.effect(
  "a post gallery-dl finds no usable file at goes on to yt-dlp, and where yt-dlp can't read it either the failure names gallery-dl's finding",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const post = "https://example.org/gallery/2";
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      yield* Deferred.fail((yield* h.gdl).end, {
        _tag: "engine_error",
        code: "no_files",
        class: { _tag: "downloader", why: "nothing" },
      });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      const y = yield* h.ytd;
      expect(y.link).toBe(post);
      expect(servedBy(yield* h.finish(y, { ok: probed(post) }))).toBe("yt-dlp");
      yield* signedInAt(h, "example.org");
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      expect(yield* h.probe("b", "https://example.org/gallery/3")).toEqual({ _tag: "started" });
      const params = { names: "a.mp3, b.psd", count: 2 };
      yield* Deferred.fail((yield* h.gdl).end, {
        _tag: "engine_error",
        code: "files_unsupported",
        class: { _tag: "downloader", why: "nothing" },
        params,
      });
      yield* TestClock.adjust("5 minutes"); // past the account's spacing
      expect(
        yield* h.finish(yield* h.ytd, {
          error: failing({ _tag: "downloader", why: "unreadable" }),
        }),
      ).toMatchObject({
        task: "b",
        e: { _tag: "failed", failure: { code: "files_unsupported", params } },
      });
    }),
);

it.effect(
  "a link its first downloader can't read goes to the next at once and the rung used shows; one it reads goes no further",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const link = "https://example.org/gallery/1";
      expect(yield* h.probe("a", link)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      yield* Deferred.fail(g.end, cannotRead);
      // No wait for the site's spacing: gallery-dl made no request.
      const y = yield* h.ytd;
      expect(y.link).toBe(link);
      const done = yield* h.finish(y, { ok: probed(link) });
      expect(done).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(servedBy(done)).toBe("yt-dlp");
      expect(h.sites.attemptOf(h.step("a", "probe"))).toMatchObject({ engine: "yt-dlp", n: 2 });
      // Another task's probe of the link finds yt-dlp's saved offer, with no
      // gallery-dl asked again and no request.
      expect(yield* h.probe("a2", link)).toEqual({ _tag: "ended" });
      expect(servedBy(yield* h.end)).toBe("yt-dlp");
      expect(yield* h.asked[0]).toBe(0);
      yield* TestClock.adjust("1 minute");
      // gallery-dl reads this one: yt-dlp is never asked.
      const other = "https://example.org/gallery/2";
      expect(yield* h.probe("b", other)).toEqual({ _tag: "started" });
      const done2 = yield* h.finish(yield* h.gdl, { ok: probed(other) });
      expect(servedBy(done2)).toBe("gallery-dl");
      expect(yield* h.asked[1]).toBe(0);
    }),
);

it.effect(
  "a real refusal stops the ladder, and a link no downloader reads fails unsupported_link",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      // A removed item, as gallery-dl answers a page it reads: no other downloader is asked.
      expect(yield* h.probe("a", "https://example.org/gone")).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.gdl, { error: failing({ _tag: "final" }) })).toMatchObject({
        task: "a",
        e: { _tag: "failed", failure: { code: "engine_error" } },
      });
      expect(yield* h.asked[1]).toBe(0);
      yield* TestClock.adjust("1 minute");
      // A site's rate limit is a cooldown, not "can't read this".
      expect(yield* h.probe("b", "https://example.org/limited")).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* h.gdl, {
          error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
        }),
      ).toMatchObject({ task: "b", e: { _tag: "hold", hold: { code: "cooldown" } } });
      expect(yield* h.asked[1]).toBe(0);
      yield* TestClock.adjust("20 minutes");
      // Neither reads it: the last one's "can't read this" ends the task.
      expect(yield* h.probe("c", "https://example.org/nothing")).toEqual({ _tag: "started" });
      yield* Deferred.fail((yield* h.gdl).end, cannotRead);
      expect(yield* h.finish(yield* h.ytd, { error: cannotRead })).toMatchObject({
        task: "c",
        e: {
          _tag: "failed",
          failure: {
            code: "unsupported_link",
            params: {
              tried: [
                { engine: "gallery-dl", identity: "anonymous", answer: "no_reader" },
                { engine: "yt-dlp", identity: "anonymous", answer: "no_reader" },
              ],
            },
          },
        },
      });
    }),
);

it.effect(
  "a site's rule wins the ladder: its downloader alone, and a ruled site that names none is never asked of a downloader that only may read it",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      // Imgur's rule names gallery-dl for its albums: its "can't read this" ends there.
      expect(yield* h.probe("a", "https://imgur.com/a/AbC")).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.gdl, { error: cannotRead })).toMatchObject({
        task: "a",
        e: { _tag: "failed", failure: { code: "unsupported_link" } },
      });
      expect(yield* h.asked[1]).toBe(0);
      yield* TestClock.adjust("1 minute");
      // YouTube's rule names no downloader: the catch-all takes it as before the ladder.
      const yt = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      expect(yield* h.probe("b", yt)).toEqual({ _tag: "started" });
      expect(servedBy(yield* h.finish(yield* h.ytd, { ok: probed(yt) }))).toBe("yt-dlp");
      expect(yield* h.asked[0]).toBe(0);
      yield* TestClock.adjust("1 minute");
      // A site both tools read, which a rule leaves to yt-dlp as before, or
      // gives to gallery-dl where it was measured to read more.
      const slideshare = "https://www.slideshare.net/jo/deck";
      expect(yield* h.probe("c", slideshare)).toEqual({ _tag: "started" });
      expect(servedBy(yield* h.finish(yield* h.ytd, { ok: probed(slideshare) }))).toBe("yt-dlp");
      expect(yield* h.asked[0]).toBe(0);
      yield* TestClock.adjust("1 minute");
      const pin = "https://www.pinterest.com/pin/490892428128995317/";
      expect(yield* h.probe("d", pin)).toEqual({ _tag: "started" });
      expect(servedBy(yield* h.finish(yield* h.gdl, { ok: probed(pin) }))).toBe("gallery-dl");
      expect(yield* h.asked[1]).toBe(0);
      yield* TestClock.adjust("1 minute");
      const post = "https://scrolller.com/a-helping-hand-1k9pxikxkw";
      expect(yield* h.probe("e", post)).toEqual({ _tag: "started" });
      expect(servedBy(yield* h.finish(yield* h.gdl, { ok: probed(post) }))).toBe("gallery-dl");
      expect(yield* h.asked[1]).toBe(0);
    }),
);

// At a site with a rule and no order, a downloader that claims a link as
// its own reads it alone, and the catch-all only what none claims: the
// fixture site's items are its own downloader's, its media files yt-dlp's
// generic reader's, as the real-tool journeys download them.
it.effect(
  "at a site with a rule and no order, a link a downloader claims as its own never reaches the catch-all, and one none claims goes to it",
  () =>
    Effect.gen(function* () {
      const own = yield* Queue.unbounded<Call>();
      const ytd = yield* Queue.unbounded<Call>();
      const h = yield* setupWith(undefined, [
        {
          ...fake(own),
          id: "fixture",
          claims: (l) => (new URL(l).pathname.startsWith("/item/") ? "yes" : "no"),
        },
        { ...fake(ytd), id: "yt-dlp", claims: () => "catch_all" },
      ]);
      expect(yield* h.probe("a", fixtureSite.link("gated"))).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* Queue.take(own), {
          error: failing({ _tag: "downloader", why: "refused" }),
        }),
      ).toMatchObject({ task: "a", e: { _tag: "hold", hold: { code: "sign_in" } } });
      expect(yield* Queue.size(ytd)).toBe(0);
      yield* TestClock.adjust("1 minute");
      const media = fixtureSite.mediaLink("clip.mp4");
      expect(yield* h.probe("b", media)).toEqual({ _tag: "started" });
      expect(servedBy(yield* h.finish(yield* Queue.take(ytd), { ok: probed(media) }))).toBe(
        "yt-dlp",
      );
      expect(yield* Queue.size(own)).toBe(0);
    }),
);

it.effect("a downloader that can't read a link spends none of a signed-in account's pacing", () =>
  Effect.gen(function* () {
    const h = yield* ladderSetup;
    h.signInSettings.use = "always";
    yield* h.push("example.org", [{ name: "sid", value: "v", domain: "example.org", path: "/" }]);
    const link = "https://example.org/gallery/9";
    expect(yield* h.probe("a", link)).toEqual({ _tag: "started" });
    const g = yield* h.gdl;
    expect(g.run.cookies).toBeDefined();
    yield* Deferred.fail(g.end, cannotRead);
    // Its next downloader starts at once, signed in, with no wait for the
    // account's spacing: nothing went out for gallery-dl to spend it on.
    const y = yield* h.ytd;
    expect(y.run.cookies).toBeDefined();
    expect(servedBy(yield* h.finish(y, { ok: probed(link) }))).toBe("yt-dlp");
    // And no start was counted toward the account's hour.
    const starts = yield* h.sql<{
      readonly n: number;
    }>`SELECT count(*) AS n FROM sites_account_starts`;
    expect(starts[0]!.n).toBe(1);
  }),
);

it.effect("a probe again starts at the downloader its last attempt reached", () =>
  Effect.gen(function* () {
    const h = yield* ladderSetup;
    const link = "https://example.org/gallery/3";
    expect(yield* h.probe("a", link)).toEqual({ _tag: "started" });
    yield* Deferred.fail((yield* h.gdl).end, cannotRead);
    // yt-dlp is told to wait: the step holds, and its next offering asks no
    // gallery-dl again.
    expect(
      yield* h.finish(yield* h.ytd, { error: failing({ _tag: "backoff", after: 1000 }) }),
    ).toMatchObject({ task: "a", e: { _tag: "hold" } });
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe("a", link)).toEqual({ _tag: "started" });
    expect(servedBy(yield* h.finish(yield* h.ytd, { ok: probed(link) }))).toBe("yt-dlp");
    expect(yield* h.asked[0]).toBe(0);
  }),
);

// The hand-off (ARCHITECTURE.md, Engines, "A post's video hosted
// at the post's own site"): gallery-dl lists X's posts and yt-dlp, X's
// video downloader, probes their videos.
const handOffSetup = Effect.gen(function* () {
  const gdl = yield* Queue.unbounded<Call>();
  const ytd = yield* Queue.unbounded<Call>();
  const h = yield* setupWith(undefined, [
    { ...fake(gdl), id: "gallery-dl", claims: () => "no" },
    { ...fake(ytd), id: "yt-dlp", claims: () => "catch_all" },
  ]);
  return {
    ...h,
    gdl: Queue.take(gdl),
    ytd: Queue.take(ytd),
    ytdQueue: ytd,
    gdlAsked: Queue.size(gdl),
  };
});
const post = "https://x.com/jo/status/11";
const handOffTo = { link: "https://x.com/i/status/11", id: "1850000000000000001" };
const withHandOff = (link: string, title = "a pier", handOff = handOffTo): Probe => ({
  _tag: "probed",
  probed: {
    offer: { ...offerOf(link), catalog: { title }, handOff },
    data: {},
  },
  appliedAtSite: [],
});
it.effect(
  "an offer naming where the site's video downloader finds it is handed to that one in the same step, keyed as the item, after a fresh hit too",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      // gallery-dl's offer goes on to yt-dlp in the same step, which waits
      // only for what that attempt meets: the site's spacing, never a lookup.
      expect(yield* h.finish(yield* h.gdl, { ok: withHandOff(post) })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "pacing", params: { site: "x" } } },
      });
      // The step's next offering, past the spacing, asks yt-dlp, at its
      // link, for that video.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      const y = yield* h.ytd;
      expect([y.link, y.own]).toEqual([handOffTo.link, handOffTo.id]);
      const done = yield* h.finish(y, { ok: probed(handOffTo.link) });
      expect(done).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: { site: "x", id: "11" } } },
      });
      expect(servedBy(done)).toBe("yt-dlp");
      // Another probe of the post: gallery-dl's fresh offer hands off, and
      // yt-dlp's fresh one answers, with no request.
      expect(yield* h.probe("b", post)).toEqual({ _tag: "ended" });
      const b = yield* h.end;
      expect(b).toMatchObject({
        task: "b",
        e: { _tag: "done", value: { item: { site: "x", id: "11" } } },
      });
      expect(servedBy(b)).toBe("yt-dlp");
    }),
);

it.effect(
  "the files a post's lister left out are said by the offer of the video it handed off",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const lister = withHandOff(post);
      if (lister._tag !== "probed") throw new Error("not an offer");
      const left = {
        ...lister,
        probed: { ...lister.probed, offer: { ...lister.probed.offer, skipped: ["a.mp3"] } },
      };
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, { ok: left });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { ok: probed(handOffTo.link) })).toMatchObject({
        e: { _tag: "done", value: { offer: { skipped: ["a.mp3"] } } },
      });
    }),
);

// yt-dlp serves an Instagram post's videos in the formats it lists
// (measured anonymous and signed in, 2026-11-16; engine-gallerydl's
// test/captured holds the anonymous run).
it.effect("an Instagram post's video goes on to yt-dlp, its video downloader", () =>
  Effect.gen(function* () {
    const h = yield* handOffSetup;
    // Signed in, where gallery-dl lists a post (`testOrders`).
    yield* signedInAt(h, "instagram");
    const ig = "https://www.instagram.com/p/CuZLd-iMknW/";
    const to = { link: ig, id: "CuZLd-ha-xv" };
    expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
    expect(yield* h.finish(yield* h.gdl, { ok: withHandOff(ig, "a carousel", to) })).toMatchObject({
      task: "a",
      e: { _tag: "hold", hold: { code: "pacing", params: { site: "instagram" } } },
    });
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
    const y = yield* h.ytd;
    expect([y.link, y.own]).toEqual([to.link, to.id]);
  }),
);

// A downloader's answer to each turn goes to Host for the day's usage
// report, with the site's key where a rule names it.
it.effect(
  "tells Host each downloader's answer to each turn, ok or why not, with the identity and whether a rule names the site",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const ytd = yield* Queue.unbounded<Call>();
      const counted: Array<Counted> = [];
      const h = yield* setupWith(
        undefined,
        [
          { ...fake(gdl), id: "gallery-dl", claims: () => "no" },
          { ...fake(ytd), id: "yt-dlp", claims: () => "catch_all" },
        ],
        undefined,
        { answered: (a) => Effect.sync(() => void counted.push(a)) },
      );
      const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      yield* h.finish(yield* Queue.take(ytd), {
        error: failing({ _tag: "downloader", why: "refused" }),
      });
      expect(counted).toEqual([
        {
          site: "instagram",
          ruled: true,
          downloader: "yt-dlp",
          version: "unknown",
          identity: "anonymous",
          answer: "refused",
        },
      ]);
      const blog = "https://blog.example.org/post/1";
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("b", blog)).toEqual({ _tag: "started" });
      yield* h.finish(yield* Queue.take(ytd), { ok: probed(blog) });
      expect(counted.at(-1)).toEqual({
        site: "blog.example.org",
        ruled: false,
        downloader: "yt-dlp",
        version: "unknown",
        identity: "anonymous",
        answer: "ok",
      });
      expect(counted).toHaveLength(2);
    }),
);

// An Instagram post signed out is read by yt-dlp, which reads a public
// post's pictures and videos, before any sign-in is asked for; gallery-dl,
// its lister signed in, is refused it signed out (a 401 that no cookie is
// behind), so its order never asks it (`testOrders`).
// The order is the tools list's, read each time a link is probed: a newer
// list changes it for the links after it.
it.effect(
  "a link goes down the order the tools list in force gives, a newer list's order taking the links after it",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.ytd, { ok: probed(ig) });
      h.orders.value = { instagram: { item: { anonymous: ["gallery-dl"] } } };
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("b", "https://www.instagram.com/p/DgPp9LYDPXG/")).toEqual({
        _tag: "started",
      });
      expect((yield* h.gdl).link).toBe("https://www.instagram.com/p/DgPp9LYDPXG/");
      expect(yield* Queue.size(h.ytdQueue)).toBe(0);
    }),
);

it.effect(
  "an Instagram post signed out is read by yt-dlp alone, gallery-dl never asked, before any sign-in is asked for, and the rung used shows",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      const y = yield* h.ytd;
      expect(y.link).toBe(ig);
      const done = yield* h.finish(y, { ok: probed(ig) });
      expect(done).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(servedBy(done)).toBe("yt-dlp");
      expect(h.sites.attemptOf(h.step("a", "probe"))).toMatchObject({ engine: "yt-dlp", n: 1 });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

it.effect(
  "an Instagram post yt-dlp is refused signed out too waits for a sign-in, and signed in the lister reads it with yt-dlp never asked",
  () =>
    Effect.gen(function* () {
      const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
      const waits = (answer: DownloaderError, turn: Tried["answer"]) =>
        Effect.gen(function* () {
          const h = yield* handOffSetup;
          expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
          expect(yield* h.finish(yield* h.ytd, { error: answer })).toMatchObject({
            task: "a",
            e: {
              _tag: "hold",
              hold: {
                code: "sign_in",
                params: {
                  site: "instagram",
                  why: "unknown",
                  tried: [{ engine: "yt-dlp", identity: "anonymous", answer: turn }],
                },
              },
            },
          });
          // yt-dlp's turn, the one the post had signed out, is what the
          // wait rests on.
          expect(h.sites.triedOf(h.step("a", "probe"))).toEqual([
            { engine: "yt-dlp", identity: "anonymous", answer: turn },
          ]);
          return h;
        });
      // yt-dlp refused, its finding nothing it can download in the post, or
      // its own failure: a sign-in may change each.
      yield* waits(failing({ _tag: "downloader", why: "refused" }), "refused");
      yield* waits(
        {
          _tag: "engine_error",
          code: "post_unreadable",
          class: { _tag: "downloader", why: "nothing" },
        },
        "nothing",
      );
      const h = yield* waits(failing({ _tag: "downloader", why: "unreadable" }), "unreadable");
      yield* h.push("instagram", [
        { name: "sessionid", value: "s3cret", domain: "instagram.com", path: "/" },
      ]);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect(g.link).toBe(ig);
      const done = yield* h.finish(g, { ok: probed(ig) });
      expect(servedBy(done)).toBe("gallery-dl");
      expect(yield* Queue.size(h.ytdQueue)).toBe(0);
    }),
);

// An offer made signed out that says a signed-in account would get more:
// with Also for a better file chosen, the step goes on signed in, at the
// top of the signed-in order, under the account's pacing, and the signed-out
// offer stands if that fails; with Only when a site requires it, it is the
// offer.
const lesser = (link: string): Probe => {
  const p = probed(link);
  if (p._tag !== "probed") throw new Error("not an offer");
  return {
    ...p,
    probed: { ...p.probed, offer: { ...p.probed.offer, signedInGives: ["quality"] } },
  };
};
const betterAt = (use: "needed" | "better") =>
  Effect.gen(function* () {
    const h = yield* handOffSetup;
    const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
    h.signInSettings.use = use;
    yield* h.push("instagram", [
      { name: "sessionid", value: "s3cret", domain: "instagram.com", path: "/" },
    ]);
    expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
    const signedOut = yield* h.finish(yield* h.ytd, { ok: lesser(ig) });
    return { h, ig, signedOut };
  });
it.effect(
  "with Also for a better file chosen, a signed-out offer that says a sign-in gives more goes on to the signed-in order after the account's pacing, and its answer is the offer",
  () =>
    Effect.gen(function* () {
      const { h, ig, signedOut } = yield* betterAt("better");
      expect(signedOut).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "pacing", params: { site: "instagram" } } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect(g.link).toBe(ig);
      const done = yield* h.finish(g, { ok: probed(ig) });
      expect(servedBy(done)).toBe("gallery-dl");
      expect(done).toMatchObject({ e: { _tag: "done" } });
    }),
);

it.effect(
  "with Also for a better file chosen, a signed-in attempt that fails leaves the signed-out offer standing, still saying a sign-in gives more",
  () =>
    Effect.gen(function* () {
      const { h, ig } = yield* betterAt("better");
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      const done = yield* h.finish(yield* h.gdl, {
        error: failing({ _tag: "downloader", why: "unreadable" }),
      });
      expect(servedBy(done)).toBe("yt-dlp");
      expect(done).toMatchObject({
        e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
      });
    }),
);

it.effect(
  "with Also for a better file chosen, a task a list's walk added keeps its signed-out offer, never spending the account",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
      h.signInSettings.use = "better";
      yield* h.push("instagram", [
        { name: "sessionid", value: "s3cret", domain: "instagram.com", path: "/" },
      ]);
      yield* h.sites.probe(
        { task: "listed", epoch: 1, kind: "probe" },
        { link: ig, fromList: true },
        h.onEnd("listed"),
        0,
        undefined,
      );
      const done = yield* h.finish(yield* h.ytd, { ok: lesser(ig) });
      expect(done).toMatchObject({
        task: "listed",
        e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
      });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

it.effect(
  "with Also for a better file chosen, an upgrade whose sign-in is gone by the time its pacing ends goes back to the signed-out offer, not to a wait for a sign-in",
  () =>
    Effect.gen(function* () {
      const { h, ig } = yield* betterAt("better");
      // The sign-in goes while the step waits out the account's pacing, and
      // the signed-out offer is no longer in memory, as after a restart.
      yield* h.push("instagram", []);
      yield* TestClock.adjust("1 minute");
      // The offer made signed out is the one kept, so it answers at once.
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "ended" });
      expect(yield* h.end).toMatchObject({
        e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
      });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

it.effect(
  "with Also for a better file chosen, a signed-in attempt that fails after the signed-out offer was lost from memory, as by a restart, reads the item signed out again, and never goes signed in for it twice",
  () =>
    Effect.gen(function* () {
      const { h, ig } = yield* betterAt("better");
      yield* h.sites.taskEnded("a");
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      const failed = yield* h.finish(yield* h.gdl, {
        error: failing({ _tag: "downloader", why: "unreadable" }),
      });
      // The item goes on signed out, after the site's spacing.
      expect(failed).toMatchObject({ e: { _tag: "hold", hold: { code: "pacing" } } });
      yield* TestClock.adjust("1 minute");
      const again = yield* h.probe("a", ig);
      const anonymous = again._tag === "started" ? yield* h.ytd : undefined;
      const done =
        anonymous === undefined ? yield* h.end : yield* h.finish(anonymous, { ok: lesser(ig) });
      expect(done).toMatchObject({
        e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
      });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

it.effect(
  "with Only when a site requires it chosen, a signed-out offer that says a sign-in gives more is the offer, with the account untouched",
  () =>
    Effect.gen(function* () {
      const { h, signedOut } = yield* betterAt("needed");
      expect(signedOut).toMatchObject({
        e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
      });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

it.effect(
  "a step that starts signed out with a sign-in at hand asks yt-dlp signed out too, and goes back to gallery-dl signed in, never to yt-dlp signed in",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const ig = "https://www.instagram.com/p/DgPp9LYDPXF/";
      yield* h.push("instagram", [
        { name: "sessionid", value: "s3cret", domain: "instagram.com", path: "/" },
      ]);
      expect(yield* h.probe("a", ig)).toEqual({ _tag: "started" });
      // A removed post to yt-dlp signed out, after the site's spacing has
      // passed, which may be one only a sign-in sees (`privateLooksGone`).
      const y = yield* h.ytd;
      expect(y.run.cookies).toBeUndefined();
      yield* TestClock.adjust("1 minute");
      yield* Deferred.fail(y.end, { _tag: "gone" });
      // The step goes on in its own fiber as gallery-dl signed in.
      const g = yield* h.gdl;
      expect(g.link).toBe(ig);
      const done = yield* h.finish(g, { ok: probed(ig) });
      expect(servedBy(done)).toBe("gallery-dl");
      expect(done).toMatchObject({ e: { value: { fetchData: { identity: "signed_in" } } } });
      expect(yield* Queue.size(h.ytdQueue)).toBe(0);
    }),
);

it.effect("a post waiting for its sign-in keeps waiting across a restart, with no request", () =>
  Effect.gen(function* () {
    const h = yield* handOffSetup;
    expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
    expect(
      yield* h.finish(yield* h.gdl, { error: failing({ _tag: "downloader", why: "refused" }) }),
    ).toMatchObject({ e: { _tag: "hold", hold: { code: "sign_in", params: { site: "x" } } } });
    yield* h.restart;
    yield* TestClock.adjust("1 minute");
    // The wait says the same after the restart: why, and what was tried.
    expect(yield* h.probe("a", post)).toMatchObject({
      _tag: "hold",
      hold: {
        code: "sign_in",
        params: {
          why: "unknown",
          tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "refused" }],
        },
      },
    });
    expect(yield* h.gdlAsked).toBe(0);
  }),
);

// Reddit turns a signed-out client away from any address, which no sign-in
// of the user's makes a lie: the wait says its connection was turned away.
it.effect(
  "a Reddit post turned away signed out waits for a sign-in, saying the connection was",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      expect(yield* h.probe("a", "https://www.reddit.com/r/pics/comments/abc123/a_title/")).toEqual(
        {
          _tag: "started",
        },
      );
      expect(
        yield* h.finish(yield* h.gdl, {
          error: failing({ _tag: "downloader", why: "turned_away" }),
        }),
      ).toMatchObject({
        e: {
          _tag: "hold",
          hold: {
            code: "sign_in",
            params: {
              site: "reddit",
              why: "connection",
              tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "turned_away" }],
            },
          },
        },
      });
    }),
);

// gallery-dl's Tumblr key is shared by everyone who uses it, and Tumblr stops
// answering it most days: that spent allowance is gallery-dl's, never the
// site's, so yt-dlp, which reads Tumblr's video and audio posts, goes on at
// once while the key is spent.
const spent = (until: string) => failing({ _tag: "downloader", why: "allowance", until } as never);
it.effect(
  "gallery-dl's spent Tumblr allowance holds only gallery-dl: a video post goes to yt-dlp at once, and a post only gallery-dl reads waits until the key resets, saying what each downloader answered",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const reset = new Date(Date.now() + 20 * 3_600_000).toISOString();
      // An image post: gallery-dl's key is spent, and yt-dlp reads no image.
      const image = "https://someblog.tumblr.com/post/7123456789/a-slug";
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.gdl, { error: spent(reset) })).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: cannotRead })).toMatchObject({
        task: "a",
        e: {
          _tag: "hold",
          hold: {
            code: "allowance",
            params: {
              site: "tumblr",
              engine: "gallery-dl",
              own: false,
              tried: [
                { engine: "gallery-dl", identity: "anonymous", answer: "allowance" },
                { engine: "yt-dlp", identity: "anonymous", answer: "no_reader" },
              ],
            },
            tryNow: false,
          },
        },
      });
      // A video post: yt-dlp reads it with gallery-dl never started.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("b", "https://someblog.tumblr.com/post/7123456790/a-video")).toEqual({
        _tag: "started",
      });
      const y = yield* h.ytd;
      expect(y.link).toBe("https://someblog.tumblr.com/post/7123456790/a-video");
      expect(yield* h.finish(y, { ok: probed(y.link) })).toMatchObject({
        task: "b",
        e: { _tag: "done" },
      });
      expect(yield* h.asked[0]).toBe(0);
      // The skipped turn shows in the trail.
      expect(h.sites.triedOf(h.step("b", "probe"))).toEqual([
        { engine: "gallery-dl", identity: "anonymous", answer: "allowance" },
      ]);
      // The same image post waits again with no request, until the key resets.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", image)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: cannotRead })).toMatchObject({
        task: "c",
        e: {
          _tag: "hold",
          hold: {
            code: "allowance",
            params: {
              engine: "gallery-dl",
              tried: [
                { engine: "gallery-dl", identity: "anonymous", answer: "allowance" },
                { engine: "yt-dlp", identity: "anonymous", answer: "no_reader" },
              ],
            },
          },
        },
      });
      expect(yield* h.asked[0]).toBe(0);
    }),
);

// Each site whose own key a user can set (`site_key.<site>`) has one shipped
// downloader that takes it, and a downloader takes a key only where the user
// can set one: else a key set would reach no run.
it("every site's own key setting has the one shipped downloader that takes it", () => {
  const settable = Object.keys(settingFields)
    .filter((k) => k.startsWith("site_key."))
    .map((k) => k.slice("site_key.".length))
    .toSorted();
  const shipped = [gallerydl, ytdlp];
  for (const site of settable)
    expect(
      shipped.filter((d) => d.ownKeys?.includes(site)).map((d) => d.id),
      site,
    ).toHaveLength(1);
  expect(shipped.flatMap((d) => d.ownKeys ?? []).toSorted()).toEqual(settable);
  expect(settable).not.toEqual([]);
});

// The user's own Tumblr key goes to gallery-dl in its run and to nothing
// else: what the downloader says of its failure leaves it out.
it.effect(
  "a user's own site key is given to gallery-dl's run alone and left out of what it says",
  () => {
    const logs: Array<string> = [];
    return Effect.gen(function* () {
      const h = yield* ladderSetup;
      h.set.siteKeys["tumblr"] = "S3CRET-KEY";
      const image = "https://someblog.tumblr.com/post/7123456789/a-slug";
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect(g.run.siteKey).toEqual({ site: "tumblr", key: "S3CRET-KEY" });
      const ended = yield* h.finish(g, {
        error: {
          _tag: "engine_error",
          code: "broke",
          class: { _tag: "final" },
          raw: "GET https://api.tumblr.com/v2/blog/x/posts?api_key=S3CRET-KEY failed",
        },
      });
      expect(ended).toMatchObject({ e: { _tag: "failed", failure: { code: "engine_error" } } });
      expect(JSON.stringify(ended)).not.toContain("S3CRET-KEY");
      // What it says of a page it couldn't read is logged, without the key.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", image)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, {
        error: {
          _tag: "engine_error",
          code: "unparsed",
          class: { _tag: "downloader", why: "unreadable" },
          raw: "bad reply from /v2/blog/x/posts?api_key=S3CRET-KEY",
        },
      });
      expect(logs.join("\n")).toContain("<redacted>");
      expect(logs.join("\n")).not.toContain("S3CRET-KEY");
      // No other site's run carries a key.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("b", "https://example.org/a")).toEqual({ _tag: "started" });
      expect((yield* h.gdl).run.siteKey).toBeUndefined();
      // Nor does another downloader's run at the site.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("d", image)).toEqual({ _tag: "started" });
      yield* Deferred.fail((yield* h.gdl).end, cannotRead);
      expect((yield* h.ytd).run.siteKey).toBeUndefined();
    }).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make((o) => void logs.push([o.message].flat().map(String).join(" "))),
        ]),
      ),
    );
  },
);

// Setting a key of the user's own ends the shared key's spent allowance, so
// the steps held on it go on, and a hold on the user's own key says so.
it.effect(
  "the user's own key ends gallery-dl's spent allowance at its site, wakes the steps held on it, and an allowance on that key says it is theirs",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const image = "https://someblog.tumblr.com/post/7123456789/a-slug";
      const reset = new Date(Date.now() + 20 * 3_600_000).toISOString();
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, { error: spent(reset) });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.ytd, { error: cannotRead });
      h.keys.length = 0;
      h.set.siteKeys["tumblr"] = "K1";
      yield* h.sites.siteKeyChanged("tumblr");
      expect(h.keys).toContain("allowance:tumblr:gallery-dl");
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect(g.run.siteKey?.key).toBe("K1");
      // The user's own key runs out too: the wait says it is theirs.
      expect(yield* h.finish(g, { error: spent(reset) })).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: cannotRead })).toMatchObject({
        e: { _tag: "hold", hold: { code: "allowance", params: { own: true } } },
      });
    }),
);

// An allowance spent on the shared key, answered after the user set a key of
// their own, says nothing of the key now in use: nothing is recorded, and the
// next task's probe asks it again, as the key they set.
it.effect(
  "an allowance answered on a key the user has since changed is no allowance of the key now in use",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const image = "https://someblog.tumblr.com/post/7123456789/a-slug";
      const reset = new Date(Date.now() + 20 * 3_600_000).toISOString();
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect(g.run.siteKey).toBeUndefined();
      h.set.siteKeys["tumblr"] = "K1";
      yield* h.sites.siteKeyChanged("tumblr");
      yield* h.finish(g, { error: spent(reset) });
      expect(yield* h.sql`SELECT downloader FROM sites_cooldowns`).toEqual([]);
      // Another task's probe at the site still asks gallery-dl, on the key set.
      yield* TestClock.adjust("1 hour");
      expect(yield* h.probe("b", "https://someblog.tumblr.com/post/7123456790/b-slug")).toEqual({
        _tag: "started",
      });
      expect((yield* h.gdl).run.siteKey?.key).toBe("K1");
    }),
);

// A site's cooldown ends when its trial succeeds, and its row goes with it;
// the downloader's allowance kept beside it is not the site's, and stays.
it.effect(
  "the end of a site's cooldown leaves a downloader's spent allowance standing, a restart too",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const image = "https://someblog.tumblr.com/post/7123456789/a-slug";
      const reset = new Date(Date.now() + 20 * 3_600_000).toISOString();
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, { error: spent(reset) });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", image)).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* h.ytd, {
          error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
        }),
      ).toMatchObject({ e: { _tag: "hold", hold: { code: "cooldown", tryNow: true } } });
      yield* TestClock.adjust("1 minute");
      const video = "https://someblog.tumblr.com/post/7123456790/a-video";
      expect(yield* h.probe("b", video, { tryAt: 3_600 * S })).toEqual({ _tag: "started" });
      const y = yield* h.ytd;
      expect(yield* h.finish(y, { ok: probed(y.link) })).toMatchObject({ e: { _tag: "done" } });
      // The cooldown's row went, the allowance's stays.
      expect(yield* h.sql`SELECT downloader FROM sites_cooldowns`).toEqual([
        { downloader: "gallery-dl" },
      ]);
      yield* h.restart;
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", image)).toEqual({ _tag: "started" });
      expect((yield* h.ytd).link).toBe(image);
      expect(yield* h.asked[0]).toBe(0);
    }),
);

// The site's own word is the wait's reason, and what a downloader answered
// the turn it shows.
it.effect("a wall's reason is why the sign-in is waited for, whatever the downloader's turn", () =>
  Effect.gen(function* () {
    const h = yield* handOffSetup;
    expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
    expect(
      yield* h.finish(yield* h.gdl, { error: failing({ _tag: "wall", reason: "age" }) }),
    ).toMatchObject({
      e: {
        _tag: "hold",
        hold: {
          code: "sign_in",
          params: {
            why: "age",
            tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "age" }],
          },
        },
      },
    });
  }),
);

// Try now past a wait Arroxy only guessed at is the item tried again without
// the sign-in, as the user asks; what it finds is the wait's new evidence.
it.effect(
  "Try now past a sign-in wait Arroxy only guessed at runs the signed-out ladder again, from a fresh trail",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, { error: failing({ _tag: "downloader", why: "refused" }) });
      yield* TestClock.adjust("1 minute");
      // A Try now older than the wait passes nothing.
      expect(yield* h.probe("a", post, { tryAt: 0 })).toMatchObject({ _tag: "hold" });
      expect(yield* h.gdlAsked).toBe(0);
      expect(yield* h.probe("a", post, { tryAt: 3_600 * S })).toEqual({ _tag: "started" });
      const again = yield* h.gdl;
      expect(again.run.cookies).toBeUndefined();
      expect(
        yield* h.finish(again, { error: failing({ _tag: "downloader", why: "bot_check" }) }),
      ).toMatchObject({
        e: {
          _tag: "hold",
          hold: {
            code: "sign_in",
            params: {
              why: "connection",
              tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "bot_check" }],
            },
          },
        },
      });
    }),
);

// The user's own signed-in start with no sign-in to send waits as chosen;
// Try now gives way to it once, and no account was tried, so a refusal then
// is one more reason for the sign-in, never "the signed-in account can't see
// this".
it.effect(
  "Try now past a wait for a sign-in the user chose runs the item signed out once, and its refusal waits for the sign-in again, never failing for an account never sent",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      yield* h.signIns.write("x", { use: "always" }, undefined, false, () => ({}), true);
      expect(yield* h.probe("a", post)).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { why: "chosen" }, tryNow: true },
      });
      expect(yield* h.gdlAsked).toBe(0);
      expect(yield* h.probe("a", post, { tryAt: 3_600 * S })).toEqual({ _tag: "started" });
      const again = yield* h.gdl;
      expect(again.run.cookies).toBeUndefined();
      expect(
        yield* h.finish(again, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: {
          _tag: "hold",
          hold: {
            code: "sign_in",
            params: {
              why: "unknown",
              tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "refused" }],
            },
          },
        },
      });
    }),
);

// A wait on the site's own word is no guess: Try now passes it by nothing.
it.effect("Try now passes no sign-in wait the site itself asked for", () =>
  Effect.gen(function* () {
    const h = yield* handOffSetup;
    expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
    const held = yield* h.finish(yield* h.gdl, { error: failing({ _tag: "wall", reason: "age" }) });
    expect(held).toMatchObject({ e: { hold: { code: "sign_in", tryNow: false } } });
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe("a", post, { tryAt: 3_600 * S })).toMatchObject({ _tag: "hold" });
    expect(yield* h.gdlAsked).toBe(0);
  }),
);

// Neither downloader reads an Instagram profile signed out, so each has its
// turn and each one's refusal is the evidence for the sign-in; gallery-dl's
// request went out, so yt-dlp's waits the site's spacing, never back to back.
it.effect(
  "an Instagram profile both downloaders are refused signed out waits for the sign-in, yt-dlp's turn spaced after gallery-dl's",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const profile = "https://www.instagram.com/nashpromptengineer/";
      const refused = failing({ _tag: "downloader", why: "refused" });
      expect(yield* h.probe("a", profile)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.gdl, { error: refused })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "pacing", params: { site: "instagram" } } },
      });
      expect(yield* Queue.size(h.ytdQueue)).toBe(0);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", profile)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: refused })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "instagram" } } },
      });
      expect(h.sites.triedOf(h.step("a", "probe"))).toEqual([
        { engine: "gallery-dl", identity: "anonymous", answer: "refused" },
        { engine: "yt-dlp", identity: "anonymous", answer: "refused" },
      ]);
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

// Why a step's item went out signed in is kept with the switch, so a hold
// a restart recomputes says the same; a Retry's own switch replaces it.
it.effect(
  "a switch to the sign-in keeps why and the turns before it, and a Retry's switch replaces them",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const age = "https://x.com/mightbecursed/status/1492954264909479936";
      const why = Effect.map(
        h.sql<{ readonly why: string | null }>`SELECT why FROM sites_identities WHERE task = 'a'`,
        (rows) => rows.map((r) => (r.why === null ? null : JSON.parse(r.why))),
      );
      yield* h.probe("a", age);
      yield* h.finish(yield* h.gdl, { error: failing({ _tag: "downloader", why: "refused" }) });
      expect(yield* why).toEqual([
        {
          why: "unknown",
          tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "refused" }],
        },
      ]);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("a", age, { epoch: 2 });
      yield* h.finish(yield* h.gdl, { error: failing({ _tag: "wall", reason: "age" }) });
      expect(yield* why).toEqual([
        { why: "age", tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "age" }] },
      ]);
    }),
);

// What each tool answered signed out, captured by a measurement run of the
// pinned tools on 2026-12-01 (yt-dlp 2026.10.26, `yt-dlp -J
// --ignore-no-formats-error <link>`; gallery-dl 1.33.0-dev, `gallery-dl -j
// <link>`), each line cut where the recording cut it.
const said = {
  vimeoWebClient: ytdlpSays([
    "ERROR: [vimeo] 76979871: The web client only works when logged-in. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (vimeo) to provide account credentials.",
  ]),
  storiesNotFound: gallerydlSays("NotFoundError", "Requested user could not be found"),
  storiesLogIn: ytdlpSays([
    "ERROR: [instagram:story] You need to log in to access this content. Use --cookies-from-browser or --cookies for the authentication.",
  ]),
  xAgeUnavailable: gallerydlSays("AbortExtraction", "'Unavailable'"),
  profileUnextracted: ytdlpSays([
    "ERROR: [instagram:user] instagram: Unable to extract data; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues",
  ]),
};

// yt-dlp reads Vimeo's public videos only through a client of its own that
// it says needs a sign-in: its own rule, which no row of its table knows, so
// no downloader read the video and a sign-in may.
it.effect(
  'a public Vimeo video yt-dlp can\'t read signed out waits for a sign-in, not "yt-dlp failed"',
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      expect(yield* h.probe("a", "https://vimeo.com/76979871")).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: said.vimeoWebClient })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "vimeo" } } },
      });
    }),
);

// Instagram's stories, signed out: gallery-dl says the account isn't
// found and yt-dlp says to log in, though a signed-in visitor sees them.
it.effect(
  'Instagram stories signed out wait for a sign-in after both downloaders had their turn, not "Removed at its site"',
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const stories = "https://www.instagram.com/stories/instagram/";
      expect(yield* h.probe("a", stories)).toEqual({ _tag: "started" });
      // gallery-dl's request was made: yt-dlp waits the site's spacing.
      expect(yield* h.finish(yield* h.gdl, { error: said.storiesNotFound })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "pacing", params: { site: "instagram" } } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", stories)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: said.storiesLogIn })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "instagram" } } },
      });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

// A real profile signed out: gallery-dl's user lookup says "Requested user
// could not be found" of any failure, a 401 included, and yt-dlp's profile
// reader "Unable to extract data" (captured by the same run, yt-dlp
// 2026.10.26, `yt-dlp -J --flat-playlist https://www.instagram.com/instagram/`).
// Signed out a mistyped profile answers the same, so neither is called
// removed: only a gone from every downloader that read the link would be.
it.effect(
  "an Instagram profile gallery-dl finds gone and yt-dlp can't read, signed out, waits for a sign-in, as a real one is read so",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const profile = "https://www.instagram.com/instagram/";
      expect(yield* h.probe("a", profile)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.gdl, { error: said.storiesNotFound })).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", profile)).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, { error: said.profileUnextracted })).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "instagram" } } },
      });
    }),
);

// X's age-restricted post, signed out: gallery-dl aborts with the one word
// "Unavailable", which says nothing sure about the post.
it.effect('an age-restricted X post signed out waits for a sign-in, not "gallery-dl failed"', () =>
  Effect.gen(function* () {
    const h = yield* handOffSetup;
    const age = "https://x.com/mightbecursed/status/1492954264909479936";
    expect(yield* h.probe("a", age)).toEqual({ _tag: "started" });
    expect(yield* h.finish(yield* h.gdl, { error: said.xAgeUnavailable })).toMatchObject({
      task: "a",
      e: { _tag: "hold", hold: { code: "sign_in", params: { site: "x" } } },
    });
  }),
);

it.effect(
  "a step that hands off runs throughout, and stopped then reports no end and hands off when offered again",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      yield* h.probe("a", post);
      const g = yield* h.gdl;
      // yt-dlp's attempt waits at the gate until the test lets it go on.
      const gate = yield* h.pauseNext;
      yield* Deferred.succeed(g.end, withHandOff(post));
      yield* Deferred.await(gate.entered);
      // One step, running throughout, which a pause or a route change finds;
      // read at the gate and checked once it is let go, so a step that
      // isn't running fails here rather than hanging at the gate.
      const runningAtGate = h.sites.running(h.step("a", "probe"));
      const stopping = yield* Effect.forkChild(h.sites.stop(h.step("a", "probe")), {
        startImmediately: true,
      });
      yield* Deferred.succeed(gate.go, undefined);
      yield* Fiber.join(stopping);
      expect(runningAtGate).toBe(true);
      expect(h.sites.running(h.step("a", "probe"))).toBe(false);
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      expect(yield* h.probe("a", post)).toEqual({ _tag: "started" });
      const y = yield* h.ytd;
      expect(y.link).toBe(handOffTo.link);
      // The next end is yt-dlp's attempt's own: the stopped step reported none.
      yield* Deferred.succeed(y.end, probed(handOffTo.link));
      expect(yield* h.end).toMatchObject({ task: "a", e: { _tag: "done" } });
    }),
);

it.effect(
  "a list's offer, or one from the site's video downloader itself, is never handed off",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const header: ListHeader = { link: post, kind: "post", newestFirst: false };
      const w = walkOf([]);
      yield* h.probe("a", post, { walk: w.walk });
      const c = yield* h.gdl;
      yield* (c.report as ProbeReport).list(header);
      const listOffer = { ...offerOf(post), list: header, handOff: handOffTo };
      expect(
        yield* h.finish(c, {
          ok: { _tag: "probed", probed: { offer: listOffer, data: {} }, appliedAtSite: [] },
        }),
      ).toMatchObject({ task: "a", e: { _tag: "done" } });
      // yt-dlp's own answer, for a link its site sends it, as a Space's,
      // even one naming where yt-dlp finds it.
      yield* TestClock.adjust("1 minute");
      yield* h.probe("b", "https://x.com/i/spaces/1OdKrBnaEPXKX");
      const y = yield* h.ytd;
      expect(yield* h.finish(y, { ok: withHandOff(post) })).toMatchObject({
        task: "b",
        e: { _tag: "done" },
      });
    }),
);

// Bug: the hand-off was forgotten once a hold met it, so the step went back
// to gallery-dl, whose request reset the site's spacing that held yt-dlp's
// attempt, round after round.
it.effect(
  "a step keeps its hand-off through a hold on the video downloader's attempt, never asking its lister again",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const video = { site: "x", id: `11#${handOffTo.id}` };
      // An entry's task: a walk and its item, with no offer kept for it.
      const asks = { item: video, walk: walkOf([]).walk };
      expect(yield* h.probe("e", post, asks)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect([g.own, g.walk]).toEqual([handOffTo.id, undefined]);
      expect(yield* h.finish(g, { ok: withHandOff(post) })).toMatchObject({ e: { _tag: "hold" } });
      // yt-dlp's attempt waits out the spacing gallery-dl's request set.
      for (let i = 0; i < 3; i++)
        expect(yield* h.probe("e", post, asks)).toMatchObject({ _tag: "hold" });
      expect(yield* h.gdlAsked).toBe(0);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("e", post, asks)).toEqual({ _tag: "started" });
      const y = yield* h.ytd;
      expect([y.link, y.own]).toEqual([handOffTo.link, handOffTo.id]);
      yield* h.finish(y, { ok: probed(handOffTo.link) });
    }),
);

it.effect(
  "a post's video entry with a hand-off goes to the site's video downloader for its own id, one without stays its lister's, and the listing gives neither's offer as the row's",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const header: ListHeader = { link: post, kind: "post", newestFirst: false };
      const w = walkOf([]);
      yield* h.probe("a", post, { walk: w.walk });
      const c = yield* h.gdl;
      const report = c.report as ProbeReport;
      yield* report.list(header);
      // gallery-dl's offers for a video, with its picture and sound, and
      // for a GIF, a picture alone that it keeps.
      const picture = { id: "picture", kind: "picture" } as const;
      const sound = { id: "sound:und", kind: "sound" } as const;
      const videoOffer = { ...offerOf(post), parts: [picture, sound], handOff: handOffTo };
      const gifOffer = { ...offerOf(post), catalog: { title: "gif" }, parts: [picture] };
      yield* report.entries(
        [
          {
            link: post,
            id: handOffTo.id,
            isList: false,
            position: 1,
            probed: { offer: videoOffer, data: {} },
          },
          {
            link: post,
            id: "GaBcDeF",
            isList: false,
            position: 2,
            probed: { offer: gifOffer, data: {} },
          },
        ],
        { position: 2 },
      );
      yield* h.finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(post), list: header }, data: {} },
          appliedAtSite: [],
        },
      });
      const [video, still] = w.batches[0]!.rows;
      // The video's row carries what it holds, never gallery-dl's offer.
      expect(video).toMatchObject({
        holds: ["picture", "sound"],
        leadsTo: { site: "x", id: `11#${handOffTo.id}` },
      });
      expect(video).not.toHaveProperty("probed");
      expect(still).toMatchObject({ probed: { offer: { catalog: { title: "gif" } } } });
      // Its entry's probe: gallery-dl's kept offer hands it to yt-dlp at once.
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      expect(yield* h.probe("v", post, { item: video!.leadsTo })).toEqual({ _tag: "started" });
      const y = yield* h.ytd;
      expect([y.link, y.own]).toEqual([handOffTo.link, handOffTo.id]);
      const done = yield* h.finish(y, { ok: probed(handOffTo.link) });
      expect(done).toMatchObject({ e: { _tag: "done", value: { item: video!.leadsTo } } });
      expect(servedBy(done)).toBe("yt-dlp");
      // The GIF's: gallery-dl's kept offer answers it.
      expect(yield* h.probe("g", post, { item: still!.leadsTo })).toEqual({ _tag: "ended" });
      expect(servedBy(yield* h.end)).toBe("gallery-dl");
      // One no offer is kept for: its lister, asked for its own id alone.
      yield* TestClock.adjust("1 minute");
      // Asked for its own id, with no walk, though its task walks.
      const asks = { item: { site: "x", id: "11#Zz9" }, walk: walkOf([]).walk };
      expect(yield* h.probe("n", post, asks)).toEqual({ _tag: "started" });
      const g = yield* h.gdl;
      expect([g.link, g.own, g.walk]).toEqual([post, "Zz9", undefined]);
      yield* h.finish(g, { ok: probed(post) });
    }),
);

// ---- What a link names, and walks.

const yt = (id: string): ItemKey => ({ site: "youtube", id });
// What `recognize` says a link names, from the link alone: `item` the
// item's key, `list` the list's kind and key.
const names = (link: string) => {
  const r = rules.recognize(link);
  return r._tag === "link"
    ? {
        names: r.names,
        item: r.item,
        list: r.list === undefined ? undefined : { key: r.list.key, kind: r.list.kind },
      }
    : { names: undefined, item: undefined, list: undefined };
};

// What a list's entries are is the site rules' word, which clients only
// label: videos at YouTube, tracks for an album wherever it is, posts in a
// gallery, and items where Arroxy can't tell.
it.each([
  ["https://www.youtube.com/playlist?list=PLabc123", "videos"],
  ["https://www.youtube.com/@somechannel", "videos"],
  ["https://music.youtube.com/playlist?list=OLAK5uy_abc123", "tracks"],
  ["https://www.instagram.com/someone/", "posts"],
  ["https://mangadex.org/title/a96676e5-8ae2-425e-b549-7f15dd34a6d8", "items"],
])("%s's entries are its %s", (link, word) => {
  expect(rules.recognize(link)).toMatchObject({ list: { entryWord: word } });
});

it("the word for a channel's tab whose entries aren't videos is items, and a site with no rule is told by the list's kind alone", () => {
  expect(rules.entryWordOf("youtube", "tab", "videos")).toBe("videos");
  expect(rules.entryWordOf("youtube", "tab", "playlists")).toBe("items");
  expect(rules.entryWordOf("youtube", "tab", "releases")).toBe("items");
  expect(rules.entryWordOf("example.org", "playlist")).toBe("items");
  expect(rules.entryWordOf("example.org", "gallery")).toBe("posts");
  expect(rules.entryWordOf("example.org")).toBe("items");
});

// A pasted link is cleaned of trackers before anything reads it, and a
// tracker's redirect unwrapped, so it is the same item as the bare link and
// what the user sees and Arroxy stores carries no tracking.  The
// trackers and redirects are the kinds people paste: share and campaign
// tags, a search result's or a feed's redirect.  A link's own params stay.
it.each([
  [
    "https://www.youtube.com/watch?v=aBcDeFgHiJk&si=XyZ&feature=share&utm_source=x",
    "https://www.youtube.com/watch?v=aBcDeFgHiJk",
    yt("aBcDeFgHiJk"),
  ],
  [
    "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=PLx&index=3&t=42",
    "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=PLx&index=3&t=42",
    yt("aBcDeFgHiJk"),
  ],
  // On a site with no rule, the item is its path and query.
  [
    "https://example.org/v/clip?utm_source=newsletter&fbclid=abc",
    "https://example.org/v/clip",
    { site: "example.org", id: "/v/clip" },
  ],
  [
    "https://www.google.com/url?q=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DaBcDeFgHiJk&sa=D",
    "https://www.youtube.com/watch?v=aBcDeFgHiJk",
    yt("aBcDeFgHiJk"),
  ],
  // A redirect to a link with trackers of its own.
  [
    "https://out.reddit.com/t3_x?url=https%3A%2F%2Fexample.org%2Fv%3Futm_source%3Dx&token=1",
    "https://example.org/v",
    { site: "example.org", id: "/v" },
  ],
  [
    "https://www.instagram.com/p/C0deXyZ/?igsh=abc",
    "https://www.instagram.com/p/C0deXyZ/",
    { site: "instagram", id: "C0deXyZ" },
  ],
])("%s is %s, the item %o", (link, cleaned, item) => {
  expect(rules.recognize(link)).toMatchObject({ _tag: "link", cleaned, item });
});

// A link's start time is the core's,
// so every client offers the same "Start at".
it.each([
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=232", 232_000],
  ["https://youtu.be/aBcDeFgHiJk?t=1m30s", 90_000],
  ["https://www.youtube.com/embed/aBcDeFgHiJk?start=75", 75_000],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=1h2m3s", 3_723_000],
  ["http://fixture.test/item/course?t=232", 232_000],
  ["https://example.org/talk.mp4#t=1:02:05", 3_725_000],
  ["https://example.org/talk.mp4#t=10.5,20", 10_500],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk", undefined],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=0", undefined],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=soon", undefined],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=3:52", 232_000],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=3m52s", 232_000],
  // No start past a week, nor one that rounds to none.
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=99999999999999999999", undefined],
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk&t=0.0001", undefined],
  // The link a tracker's redirect wraps.
  [
    "https://www.google.com/url?q=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DaBcDeFgHiJk%26t%3D90&sa=D",
    90_000,
  ],
  // A list starts nowhere in it.
  ["https://www.youtube.com/playlist?list=PLaBcDeFgHiJkLmNoPqRsTuVwXyZ012345#t=10", undefined],
  // A site's own parameter means nothing elsewhere.
  ["https://example.org/talk?t=90", undefined],
] as const)("%s starts at %s ms", (link, start) => {
  const r = rules.recognize(link);
  expect(r._tag === "link" ? r.start : "ignored").toBe(start);
});

it("keeps a link's media fragment start on its cleaned link, and drops any other fragment", () => {
  expect(rules.recognize("https://example.org/talk.mp4#t=10.5,20")).toMatchObject({
    cleaned: "https://example.org/talk.mp4#t=10.5,20",
  });
  expect(rules.recognize("https://example.org/talk.mp4#intro")).toMatchObject({
    cleaned: "https://example.org/talk.mp4",
  });
  // A list's link keeps none, so it repeats the same list without it.
  const list = "https://www.youtube.com/playlist?list=PLaBcDeFgHiJkLmNoPqRsTuVwXyZ012345";
  expect(rules.recognize(`${list}#t=10`)).toMatchObject({ cleaned: list });
});

// Each link with what it names, its item's key, its list's kind, and
// whether the link says the list's key: a channel named by its handle or an
// old name doesn't say which channel id its listing keys it by.
it.each([
  // A video, a short, a youtu.be, embed or live link: an item by its id.
  ["https://www.youtube.com/watch?v=aBcDeFgHiJk", "item", yt("aBcDeFgHiJk"), undefined, false],
  ["https://www.youtube.com/shorts/aBcDeFgHiJk", "item", yt("aBcDeFgHiJk"), undefined, false],
  ["https://youtu.be/aBcDeFgHiJk", "item", yt("aBcDeFgHiJk"), undefined, false],
  ["https://www.youtube.com/embed/aBcDeFgHiJk", "item", yt("aBcDeFgHiJk"), undefined, false],
  ["https://www.youtube.com/live/aBcDeFgHiJk", "item", yt("aBcDeFgHiJk"), undefined, false],
  // A clip is a stretch of a video it doesn't name; a channel's live page
  // is the video it streams now, which it doesn't name either.
  [
    "https://www.youtube.com/clip/UgkxAbCdEfGhIjKlMnOpQrStUvWxYz012345",
    "item",
    undefined,
    undefined,
    false,
  ],
  ["https://www.youtube.com/@fixturewood/live", "item", undefined, undefined, false],
  [
    "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/live",
    "item",
    undefined,
    undefined,
    false,
  ],
  // Lists by their id, their kind from it.
  ["https://www.youtube.com/playlist?list=PLxyz", "list", undefined, "playlist", true],
  ["https://www.youtube.com/playlist?list=OLAK5uy_album", "list", undefined, "album", true],
  ["https://music.youtube.com/playlist?list=OLAK5uy_album", "list", undefined, "album", true],
  ["https://www.youtube.com/playlist?list=UUfixturewood", "list", undefined, "uploads", true],
  ["https://www.youtube.com/playlist?list=LL", "list", undefined, "liked", true],
  ["https://www.youtube.com/playlist?list=WL", "list", undefined, "watch_later", true],
  // A made-up shape: YouTube never puts a channel's `UC` id in `list=`.  It
  // guards against a second copy of the id rule that would disagree.
  [
    "https://www.youtube.com/playlist?list=UCfixturewoodAAAAAAAAAAA",
    "list",
    undefined,
    "channel",
    true,
  ],
  ["https://www.youtube.com/embed/videoseries?list=PLxyz", "list", undefined, "playlist", true],
  // YouTube Music's curated playlists start as a Mix's id does, and are playlists.
  [
    "https://music.youtube.com/playlist?list=RDCLAK5uy_curated",
    "list",
    undefined,
    "playlist",
    true,
  ],
  // Channels, with or without a tab, keyed where the link gives the channel's id.
  ["https://www.youtube.com/@fixturewood", "list", undefined, "channel", false],
  ["https://www.youtube.com/@fixturewood/videos", "list", undefined, "tab", false],
  ["https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA", "list", undefined, "channel", true],
  [
    "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/shorts",
    "list",
    undefined,
    "tab",
    true,
  ],
  ["https://www.youtube.com/c/FixtureWood", "list", undefined, "channel", false],
  ["https://www.youtube.com/user/fixturewood/streams", "list", undefined, "tab", false],
  // Searches: YouTube's, YouTube Music's, and a channel's own.
  ["https://www.youtube.com/results?search_query=desk+build", "list", undefined, "search", true],
  ["https://music.youtube.com/search?q=desk+build", "list", undefined, "search", true],
  [
    "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/search?query=desk",
    "list",
    undefined,
    "search",
    true,
  ],
  ["https://www.youtube.com/@fixturewood/search?query=desk", "list", undefined, "search", false],
  // YouTube Music's browse and show pages.
  ["https://music.youtube.com/browse/VLPLxyz", "list", undefined, "playlist", true],
  ["https://music.youtube.com/browse/MPREb_album", "list", undefined, "album", true],
  ["https://music.youtube.com/browse/UCfixturewoodAAAAAAAAAAA", "list", undefined, "channel", true],
  ["https://music.youtube.com/show/VLPLpodcast", "list", undefined, "show", true],
  // A video link with `list=` names both, a Mix included.
  [
    "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=PLxyz",
    "both",
    yt("aBcDeFgHiJk"),
    "playlist",
    true,
  ],
  [
    "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=RDaBcDeFgHiJk",
    "both",
    yt("aBcDeFgHiJk"),
    "mix",
    true,
  ],
  ["https://youtu.be/aBcDeFgHiJk?list=PLxyz", "both", yt("aBcDeFgHiJk"), "playlist", true],
  // The fixture site's item, list, and item in a list.
  [fixtureSite.link("one"), "item", { site: "fixture", id: "one" }, undefined, false],
  [fixtureSite.listLink("pl"), "list", undefined, "playlist", true],
  [fixtureSite.inListLink("one", "pl"), "both", { site: "fixture", id: "one" }, "playlist", true],
  // A site without rules: an item, whose probe may find a list.
  [
    "https://example.org/feed.xml",
    "item",
    { site: "example.org", id: "/feed.xml" },
    undefined,
    false,
  ],
] as const)("%s names %s, with no request", (link, named, item, kind, keyed) => {
  const r = names(link);
  expect(r.names).toBe(named);
  expect(r.item).toEqual(item);
  expect(r.list?.kind).toBe(kind);
  // A list is keyed at its link's site, as its items are.
  const site = new URL(link).hostname === "fixture.test" ? "fixture" : "youtube";
  expect(r.list?.key?.site).toBe(keyed ? site : undefined);
});

// The gallery sites' links: a post by the site's own id for it,
// whichever of the site's links names it, so one post is one item; a
// profile, a blog, a gallery or a manga a gallery list, keyed as its link
// names it, a profile by its username in any case, where the site's
// listings give no id for the account (Tumblr, DeviantArt, Imgur; Reddit's
// names never change).  An account's page on X, Instagram and Bluesky is
// keyed by the account's own id (below).
const galleryPosts = [
  ["https://www.instagram.com/p/C0deX_1/", { site: "instagram", id: "C0deX_1" }],
  ["https://instagram.com/reel/C0deX_1", { site: "instagram", id: "C0deX_1" }],
  ["https://x.com/jo/status/1790000000000000001", { site: "x", id: "1790000000000000001" }],
  [
    "https://twitter.com/jo/status/1790000000000000001?s=20",
    { site: "x", id: "1790000000000000001" },
  ],
  ["https://www.reddit.com/r/pics/comments/1abcde/a_title/", { site: "reddit", id: "1abcde" }],
  ["https://redd.it/1abcde", { site: "reddit", id: "1abcde" }],
  // A gallery post's own link, which gallery-dl reads as the post.
  ["https://www.reddit.com/gallery/1abcde", { site: "reddit", id: "1abcde" }],
  ["https://m.reddit.com/r/pics/comments/1abcde/a_title/", { site: "reddit", id: "1abcde" }],
  // By its author's DID, the site's own id for the account (see docs/adr/0010-items-keyed-by-site-id.md).
  [
    "https://bsky.app/profile/did:plc:abc123/post/3kabcde",
    { site: "bluesky", id: "did:plc:abc123/3kabcde" },
  ],
  ["https://someblog.tumblr.com/post/7123456789/a-slug", { site: "tumblr", id: "7123456789" }],
  ["https://www.tumblr.com/someblog/7123456789", { site: "tumblr", id: "7123456789" }],
  ["https://www.pixiv.net/en/artworks/12345678", { site: "pixiv", id: "12345678" }],
  ["https://www.deviantart.com/jo/art/A-Thing-987654321", { site: "deviantart", id: "987654321" }],
  ["https://imgur.com/gallery/a-title-AbCdEfG", { site: "imgur", id: "a/AbCdEfG" }],
  ["https://imgur.com/a/AbCdEfG", { site: "imgur", id: "a/AbCdEfG" }],
  ["https://i.imgur.com/XyZ1234.jpg", { site: "imgur", id: "XyZ1234" }],
  // A direct image on Reddit's host, by its file's id (see docs/adr/0010-items-keyed-by-site-id.md), whatever its
  // extension, as Imgur's.
  ["https://i.redd.it/abcdef123.jpg", { site: "reddit", id: "i/abcdef123" }],
  ["https://i.redd.it/abcdef123.png", { site: "reddit", id: "i/abcdef123" }],
  ["https://preview.redd.it/abcdef123.jpg?width=640", { site: "reddit", id: "i/abcdef123" }],
  ["https://www.tumblr.com/blog/view/someblog/7123456789", { site: "tumblr", id: "7123456789" }],
  ["https://someblog.tumblr.com/image/7123456789", { site: "tumblr", id: "7123456789" }],
  // A post linked under its owner, as gallery-dl reads it.
  ["https://www.instagram.com/jo/p/C0deX_1/", { site: "instagram", id: "C0deX_1" }],
  ["https://www.instagram.com/jo/reel/C0deX_1", { site: "instagram", id: "C0deX_1" }],
  [
    "https://mangadex.org/chapter/0b7e1c5e-1111-2222-3333-444455556666",
    { site: "mangadex", id: "0b7e1c5e-1111-2222-3333-444455556666" },
  ],
  // A TikTok post by its id, whoever's name the link shows, video or photo,
  // in each form gallery-dl's and yt-dlp's tiktok.py take.
  [
    "https://www.tiktok.com/@Jo.Dance/video/7301234567890123456",
    { site: "tiktok", id: "7301234567890123456" },
  ],
  [
    "https://www.tiktok.com/@someone_else/video/7301234567890123456",
    { site: "tiktok", id: "7301234567890123456" },
  ],
  [
    "https://www.tiktok.com/@jo.dance/photo/7309876543210987654",
    { site: "tiktok", id: "7309876543210987654" },
  ],
  [
    "https://www.tiktok.com/share/video/7301234567890123456",
    { site: "tiktok", id: "7301234567890123456" },
  ],
  [
    "https://www.tiktok.com/embed/v2/7301234567890123456",
    { site: "tiktok", id: "7301234567890123456" },
  ],
  [
    "https://m.tiktok.com/v/7301234567890123456.html",
    { site: "tiktok", id: "7301234567890123456" },
  ],
] as const;
it.each(galleryPosts)("%s names the post %o", (link, item) => {
  expect(names(link)).toEqual({ names: "item", item, list: undefined });
});
// A Bluesky post by its author's handle, a name they may change, is keyed
// only once its probe answers, by the DID its offer's own link names (see docs/adr/0010-items-keyed-by-site-id.md).
it("a Bluesky post linked by its author's handle names a post with no key yet", () => {
  expect(names("https://bsky.app/profile/jo.bsky.social/post/3kabcde")).toEqual({
    names: "item",
    item: undefined,
    list: undefined,
  });
});

const galleryLists = [
  ["https://www.reddit.com/r/Pics/", { site: "reddit", id: "r/pics" }],
  ["https://www.reddit.com/user/Jo/submitted", { site: "reddit", id: "u/jo" }],
  ["https://someblog.tumblr.com/", { site: "tumblr", id: "someblog" }],
  ["https://www.pixiv.net/en/users/4242", { site: "pixiv", id: "users/4242" }],
  ["https://www.deviantart.com/jo/gallery", { site: "deviantart", id: "jo" }],
  ["https://imgur.com/user/jo", { site: "imgur", id: "user/jo" }],
  // A profile's tab or likes, a sort, a folder, a tag: each its own (see docs/adr/0010-items-keyed-by-site-id.md),
  // by the site's own names where yt-dlp is the site's video downloader,
  // else by the link's host, path and query.
  ["https://x.com/hashtag/Cats", { site: "x", id: "hashtag/cats" }],
  ["https://www.reddit.com/user/Jo/saved/", { site: "reddit", id: "u/jo/saved" }],
  ["https://www.reddit.com/r/Pics/top/?t=week", { site: "reddit", id: "r/pics/top?t=week" }],
  ["https://www.reddit.com/r/Pics/search?q=cats", { site: "reddit", id: "r/pics/search?q=cats" }],
  // The signed-in account's home feed, and each of its sorts (see docs/adr/0010-items-keyed-by-site-id.md).
  ["https://www.reddit.com/", { site: "reddit", id: "home" }],
  ["https://www.reddit.com/top/?t=week", { site: "reddit", id: "home/top?t=week" }],
  ["https://old.reddit.com/best/", { site: "reddit", id: "home/best" }],
  // A language prefix goes, and only that: a tag's two letters stay.
  ["https://www.pixiv.net/en/tags/ai", { site: "pixiv", id: "pixiv.net/tags/ai" }],
  // Instagram's own pages are never a user's.
  ["https://www.instagram.com/reels/", { site: "instagram", id: "instagram.com/reels" }],
  ["https://x.com/search?q=cats&f=live", { site: "x", id: "search?q=cats&f=live" }],
  ["https://x.com/search?q=cats&f=top", { site: "x", id: "search?q=cats&f=top" }],
  [
    "https://www.deviantart.com/jo/gallery/12345/a-title",
    // With the folder's title, which gallery-dl finds it by.
    { site: "deviantart", id: "deviantart.com/jo/gallery/12345/a-title" },
  ],
  [
    "https://www.deviantart.com/search?q=cats",
    { site: "deviantart", id: "deviantart.com/search?q=cats" },
  ],
  [
    "https://someblog.tumblr.com/tagged/cats/",
    { site: "tumblr", id: "tumblr.com/someblog/tagged/cats" },
  ],
  [
    "https://mangadex.org/title/0B7E1C5E-1111-2222-3333-444455556666/a-manga",
    { site: "mangadex", id: "0b7e1c5e-1111-2222-3333-444455556666" },
  ],
  // A TikTok user's likes, reposts and saved posts, which are others'
  // posts and report no owner, by the name the link shows.
  ["https://www.tiktok.com/@Jo.Dance/liked", { site: "tiktok", id: "tiktok.com/@jo.dance/liked" }],
  [
    "https://www.tiktok.com/@jo.dance/reposts",
    { site: "tiktok", id: "tiktok.com/@jo.dance/reposts" },
  ],
] as const;
it.each(galleryLists)("%s names a gallery list, keyed %o", (link, key) => {
  expect(names(link)).toEqual({ names: "list", item: undefined, list: { kind: "gallery", key } });
});

// An account's page on X, Instagram, Bluesky and TikTok, its profile or a tab, is
// keyed by the account's own id its listing reports, never by the name a
// link shows, so a renamed account's pages stay theirs (see docs/adr/0010-items-keyed-by-site-id.md); a link by
// the id names it at once.  Ids hand-written, in each site's form.
const accountPages = [
  ["https://x.com/Jo", "44196397", { site: "x", id: "44196397" }],
  ["https://x.com/Jo/media", "44196397", { site: "x", id: "44196397/media" }],
  ["https://x.com/Jo/likes", "44196397", { site: "x", id: "44196397/likes" }],
  ["https://www.instagram.com/Jo.Photos/", "1234567", { site: "instagram", id: "1234567" }],
  ["https://www.instagram.com/Jo/posts/", "1234567", { site: "instagram", id: "1234567/posts" }],
  ["https://www.instagram.com/Jo/reels/", "1234567", { site: "instagram", id: "1234567/reels" }],
  ["https://www.instagram.com/Jo/tagged/", "1234567", { site: "instagram", id: "1234567/tagged" }],
  [
    "https://www.instagram.com/Jo/highlights/",
    "1234567",
    { site: "instagram", id: "1234567/highlights" },
  ],
  [
    "https://www.instagram.com/stories/Jo/",
    "1234567",
    { site: "instagram", id: "1234567/stories" },
  ],
  [
    "https://bsky.app/profile/jo.bsky.social",
    "did:plc:abc123",
    { site: "bluesky", id: "did:plc:abc123" },
  ],
  [
    "https://bsky.app/profile/Jo.bsky.social/likes",
    "did:plc:abc123",
    { site: "bluesky", id: "did:plc:abc123/likes" },
  ],
  [
    "https://bsky.app/profile/jo.bsky.social/feed/cats",
    "did:plc:abc123",
    { site: "bluesky", id: "did:plc:abc123/feed/cats" },
  ],
  [
    "https://bsky.app/profile/jo.bsky.social/lists/3kxyz",
    "did:plc:abc123",
    { site: "bluesky", id: "did:plc:abc123/lists/3kxyz" },
  ],
  // A TikTok profile is walked as its posts, so both are one list.
  [
    "https://www.tiktok.com/@Jo.Dance",
    "6812345678901234567",
    { site: "tiktok", id: "6812345678901234567" },
  ],
  [
    "https://www.tiktok.com/@jo.dance/posts",
    "6812345678901234567",
    { site: "tiktok", id: "6812345678901234567" },
  ],
  [
    "https://www.tiktok.com/@jo.dance/stories",
    "6812345678901234567",
    { site: "tiktok", id: "6812345678901234567/stories" },
  ],
] as const;
it.each(accountPages)(
  "%s is keyed by the account's id its listing reports",
  (link, account, key) => {
    expect(names(link)).toEqual({ names: "list", item: undefined, list: { kind: "gallery" } });
    expect(rules.listKeyOf(link, false)).toBeUndefined();
    expect(rules.listKeyOf(link, false, account)).toEqual(key);
  },
);
it.each([
  ["https://x.com/i/user/44196397", { site: "x", id: "44196397" }],
  ["https://bsky.app/profile/did:plc:abc123", { site: "bluesky", id: "did:plc:abc123" }],
  [
    "https://bsky.app/profile/did:plc:abc123/media",
    { site: "bluesky", id: "did:plc:abc123/media" },
  ],
] as const)("%s names its account by its own id, keyed %o", (link, key) => {
  expect(names(link)).toEqual({ names: "list", item: undefined, list: { kind: "gallery", key } });
  expect(rules.listKeyOf(link, false, key.id.split("/")[0])).toEqual(key);
});

// Vimeo's links, as yt-dlp's vimeo.py tests them (ids from its test URLs):
// one video by its numeric id however linked, so it is one item; a
// showcase by its id, under its old name album too; a channel, a group and
// a user by the name their links show, in any case, since their listings
// report no id; one Vimeo site whichever host, its links Channels.
const vimeo = (id: string): ItemKey => ({ site: "vimeo", id });
it.each([
  ["https://vimeo.com/56015672", "item", vimeo("56015672"), undefined],
  ["https://vimeo.com/160743502/abd0e13fb4", "item", vimeo("160743502"), undefined],
  ["https://player.vimeo.com/video/56015672?h=1a2b3c4d5e", "item", vimeo("56015672"), undefined],
  ["https://vimeo.com/jo/review/75629013/1a2b3c4d5e", "item", vimeo("75629013"), undefined],
  [
    "https://vimeo.com/channels/StaffPicks/143603739",
    "both",
    vimeo("143603739"),
    { kind: "playlist", key: vimeo("channels/staffpicks") },
  ],
  [
    "https://vimeo.com/showcase/3253534/video/119195465",
    "both",
    vimeo("119195465"),
    { kind: "playlist", key: vimeo("showcase/3253534") },
  ],
  [
    "https://vimeo.com/groups/travelhd/videos/22439234",
    "both",
    vimeo("22439234"),
    { kind: "playlist", key: vimeo("groups/travelhd") },
  ],
  [
    "https://vimeo.com/channels/staffpicks",
    "list",
    undefined,
    { kind: "playlist", key: vimeo("channels/staffpicks") },
  ],
  [
    "https://vimeo.com/album/3253534",
    "list",
    undefined,
    { kind: "playlist", key: vimeo("showcase/3253534") },
  ],
  [
    "https://vimeo.com/groups/TravelHD",
    "list",
    undefined,
    { kind: "playlist", key: vimeo("groups/travelhd") },
  ],
  ["https://vimeo.com/Jo", "list", undefined, { kind: "channel", key: vimeo("jo") }],
  ["https://vimeo.com/jo/videos", "list", undefined, { kind: "channel", key: vimeo("jo") }],
  [
    "https://vimeo.com/user26785108",
    "list",
    undefined,
    { kind: "channel", key: vimeo("user26785108") },
  ],
  ["https://vimeo.com/jo/likes", "list", undefined, { kind: "playlist", key: vimeo("jo/likes") }],
  // A video by a slug its owner may change: keyed once its probe answers.
  ["https://vimeo.com/user26785108/newspiritualguide", "item", undefined, undefined],
] as const)("%s names %s at Vimeo, keyed %o", (link, named, item, list) => {
  expect(names(link)).toEqual({ names: named, item, list });
  const r = rules.recognize(link);
  expect(r._tag === "link" && [r.site, r.libraryType]).toEqual(["vimeo", "channels"]);
});

// SoundCloud's and Bandcamp's links, in the forms yt-dlp's soundcloud.py
// and bandcamp.py test (slugs and ids hand-written): a track's link names
// it by its owner's and its own names, which the owner may change, so it
// has no key until its probe or entry reports the track's id (below); an
// API link names that id itself.  A SoundCloud user, a tab of theirs and a
// set by the id their listing reports; a Bandcamp album and artist by the
// names their links show, every artist's subdomain the one Bandcamp site,
// its links Music.
it.each([
  ["https://soundcloud.com/Jo-Music/first-light", "item", undefined, undefined],
  ["https://soundcloud.com/jo-music/first-light/s-AbCdEf", "item", undefined, undefined],
  ["https://m.soundcloud.com/jo-music/first-light", "item", undefined, undefined],
  [
    "https://api.soundcloud.com/tracks/1812978515",
    "item",
    { site: "soundcloud", id: "1812978515" },
    undefined,
  ],
  [
    "https://api.soundcloud.com/playlists/2284613",
    "list",
    undefined,
    { kind: "playlist", key: { site: "soundcloud", id: "sets/2284613" } },
  ],
  // A track's related lists, which no private track's token can be: by path.
  [
    "https://soundcloud.com/jo-music/first-light/recommended",
    "list",
    undefined,
    {
      kind: "gallery",
      key: { site: "soundcloud", id: "soundcloud.com/jo-music/first-light/recommended" },
    },
  ],
  ["https://soundcloud.com/jo-music", "list", undefined, { kind: "channel" }],
  ["https://soundcloud.com/jo-music/likes", "list", undefined, { kind: "tab" }],
  ["https://soundcloud.com/jo-music/sets/tides", "list", undefined, { kind: "playlist" }],
  ["https://jo-artist.bandcamp.com/track/first-light", "item", undefined, undefined],
  [
    "https://Jo-Artist.bandcamp.com/album/Tides",
    "list",
    undefined,
    { kind: "album", key: { site: "bandcamp", id: "jo-artist/album/tides" } },
  ],
  [
    "https://jo-artist.bandcamp.com/music",
    "list",
    undefined,
    { kind: "channel", key: { site: "bandcamp", id: "jo-artist/music" } },
  ],
  [
    "https://jo-artist.bandcamp.com/",
    "list",
    undefined,
    { kind: "channel", key: { site: "bandcamp", id: "jo-artist/music" } },
  ],
] as const)("%s names %s, keyed %o", (link, named, item, list) => {
  expect(names(link)).toEqual({ names: named, item, list });
  const r = rules.recognize(link);
  const site = new URL(link).hostname.endsWith("bandcamp.com") ? "bandcamp" : "soundcloud";
  expect(r._tag === "link" && [r.site, r.libraryType]).toEqual([site, "music"]);
});
it.each([
  // Under `users/`: a user's id and a track's are separate sequences.
  ["https://soundcloud.com/Jo-Music", "207965082", { site: "soundcloud", id: "users/207965082" }],
  [
    "https://soundcloud.com/jo-music/likes",
    "207965082",
    { site: "soundcloud", id: "users/207965082/likes" },
  ],
  [
    "https://soundcloud.com/jo-music/tracks",
    "207965082",
    { site: "soundcloud", id: "users/207965082/tracks" },
  ],
  [
    "https://soundcloud.com/jo-music/sets/tides",
    "2284613",
    { site: "soundcloud", id: "sets/2284613" },
  ],
] as const)("%s is keyed by the id its listing reports", (link, account, key) => {
  expect(rules.listKeyOf(link, false)).toBeUndefined();
  expect(rules.listKeyOf(link, false, account)).toEqual(key);
});
it("names a SoundCloud user's tracks by their API link as their page does", () => {
  expect(names("https://api.soundcloud.com/users/207965082").list?.key).toEqual(
    rules.listKeyOf("https://soundcloud.com/jo-music/tracks", false, "207965082"),
  );
});
it("keys every Bandcamp artist's links at the one Bandcamp site", () => {
  expect(rules.keyOf("jo-artist.bandcamp.com")).toBe("bandcamp");
  expect(rules.keyOf("other-label.bandcamp.com")).toBe("bandcamp");
});

it.effect(
  "a track or video whose link names it by a name its owner may change, at SoundCloud, Bandcamp, Nebula or Odysee, is keyed by the id its downloader reports, so a renamed one is the same item, and so is a set's row",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const track = (task: string, link: string, siteId: string) =>
        Effect.gen(function* () {
          yield* probe(task, link);
          const c = yield* call;
          const ok = probedWithId(c.link, siteId);
          return (yield* finish(c, { ok })).e;
        });
      const first = { site: "soundcloud", id: "1812978515" };
      expect(
        yield* track("a", "https://soundcloud.com/jo-music/first-light", first.id),
      ).toMatchObject({ _tag: "done", value: { item: first } });
      yield* TestClock.adjust("1 minute");
      // Renamed, user and track both: the same item.
      expect(
        yield* track("b", "https://soundcloud.com/jo-renamed/first-light-remaster", first.id),
      ).toMatchObject({ _tag: "done", value: { item: first } });
      yield* TestClock.adjust("1 minute");
      expect(
        yield* track("c", "https://jo-artist.bandcamp.com/track/first-light", "2650410135"),
      ).toMatchObject({ _tag: "done", value: { item: { site: "bandcamp", id: "2650410135" } } });
      yield* TestClock.adjust("1 minute");
      // A host-only rule's slug links alike: Nebula's and Odysee's.
      expect(
        yield* track(
          "n",
          "https://nebula.tv/videos/the-logistics",
          "84ed544d-4afd-4723-8cd5-2b95261f0abf",
        ),
      ).toMatchObject({
        _tag: "done",
        value: { item: { site: "nebula", id: "84ed544d-4afd-4723-8cd5-2b95261f0abf" } },
      });
      yield* TestClock.adjust("1 minute");
      expect(
        yield* track(
          "o",
          "https://odysee.com/@chan:5/name:e",
          "0123456789abcdef0123456789abcdef01234567",
        ),
      ).toMatchObject({
        _tag: "done",
        value: { item: { site: "odysee", id: "0123456789abcdef0123456789abcdef01234567" } },
      });
      yield* TestClock.adjust("1 minute");
      // A set's rows, by their tracks' ids; the set by its own.
      const set = "https://soundcloud.com/jo-music/sets/tides";
      const w = walkOf([]);
      yield* probe("s", set, { walk: w.walk });
      const c = yield* call;
      const header: ListHeader = {
        link: set,
        kind: "playlist",
        newestFirst: false,
        account: "2284613",
      };
      yield* (c.report as ProbeReport).list(header);
      yield* (c.report as ProbeReport).entries(
        [
          {
            link: "https://soundcloud.com/jo-music/first-light",
            siteId: first.id,
            isList: false,
            position: 1,
          },
          {
            link: "https://soundcloud.com/jo-music/tides",
            siteId: "1812978516",
            isList: false,
            position: 2,
          },
        ],
        { position: 2 },
      );
      yield* finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(set), list: header }, data: {} },
          appliedAtSite: [],
        },
      });
      expect(w.lists.map((l) => l.list)).toEqual([{ site: "soundcloud", id: "sets/2284613" }]);
      expect(w.batches[0]!.rows.map((r) => r.leadsTo)).toEqual([
        first,
        { site: "soundcloud", id: "1812978516" },
      ]);
    }),
);

// The host-only rules' links, in the forms yt-dlp's extractor for each
// site takes (its tests' links, hand-copied): an item by the site's own id
// wherever its link carries one, however linked; a list by its id where
// its link gives one.  `undefined`: a link that names its item only by a
// name its owner may change, keyed once its probe reports the site's id.
const k = (site: string, id: string): ItemKey => ({ site, id });
it.each([
  [
    "https://www.facebook.com/watch/?v=1388064706077874",
    k("facebook", "1388064706077874"),
    undefined,
  ],
  ["https://m.facebook.com/reel/1388064706077874", k("facebook", "1388064706077874"), undefined],
  [
    "https://www.facebook.com/ChristyClarkForBC/videos/vb.22819070941/10153870694020942/",
    k("facebook", "10153870694020942"),
    undefined,
  ],
  [
    "https://www.facebook.com/video.php?v=637842556329505",
    k("facebook", "637842556329505"),
    undefined,
  ],
  [
    "https://www.facebook.com/PageName/videos/1234567890/some-title",
    k("facebook", "1234567890"),
    undefined,
  ],
  // A post by its own id, whoever's page or group links it.
  [
    "https://www.facebook.com/maxlayn/posts/10153807558977570",
    k("facebook", "posts/10153807558977570"),
    undefined,
  ],
  [
    "https://www.facebook.com/groups/1024490957622648/permalink/1396382447100162/",
    k("facebook", "posts/1396382447100162"),
    undefined,
  ],
  [
    "https://www.facebook.com/groups/ateistiskselskab/posts/5af8f9d4e1f2/10154705891381553/",
    k("facebook", "posts/10154705891381553"),
    undefined,
  ],
  [
    "https://www.facebook.com/story.php?story_fbid=10153871240555942&id=123",
    k("facebook", "posts/10153871240555942"),
    undefined,
  ],
  [
    "https://www.facebook.com/somepage/posts/pfbid02abcDEF",
    k("facebook", "posts/pfbid02abcDEF"),
    undefined,
  ],
  [
    "https://www.facebook.com/permalink.php?story_fbid=pfbid0fqQuVEQyXRa9Dp4RcaTR14KHU3uULHV1EK7eckNXSH63JMuoALsAvVCJ97zAGitil&id=100068861234290",
    k("facebook", "posts/pfbid0fqQuVEQyXRa9Dp4RcaTR14KHU3uULHV1EK7eckNXSH63JMuoALsAvVCJ97zAGitil"),
    undefined,
  ],
  ["https://www.bilibili.com/video/BV13x41117TL", k("bilibili", "BV13x41117TL"), undefined],
  ["https://www.bilibili.com/video/BV13x41117TL?p=2", k("bilibili", "BV13x41117TL_p2"), undefined],
  // Its last `p`, as a number, as yt-dlp reads it.
  [
    "https://www.bilibili.com/video/BV13x41117TL?p=2&p=03",
    k("bilibili", "BV13x41117TL_p3"),
    undefined,
  ],
  // An av link by the BV id its number maps to, as yt-dlp reports both of
  // its tests' (bilibili.py).
  ["https://www.bilibili.com/video/av8903802", k("bilibili", "BV13x41117TL"), undefined],
  ["https://www.bilibili.com/video/av1074402", k("bilibili", "BV11x411K7CN"), undefined],
  ["https://www.bilibili.com/bangumi/play/ep267851", k("bilibili", "ep267851"), undefined],
  ["https://www.bilibili.com/audio/au1003142", k("bilibili", "au1003142"), undefined],
  [
    "https://space.bilibili.com/3494380876859618",
    undefined,
    { kind: "channel", key: k("bilibili", "space/3494380876859618") },
  ],
  [
    "https://space.bilibili.com/3494380876859618/upload/video",
    undefined,
    { kind: "channel", key: k("bilibili", "space/3494380876859618") },
  ],
  // A past broadcast as `v<N>`, as yt-dlp ids it (twitch.py).
  ["https://www.twitch.tv/videos/635475444", k("twitch", "v635475444"), undefined],
  ["https://www.twitch.tv/riotgames/v/6528877", k("twitch", "v6528877"), undefined],
  ["https://player.twitch.tv/?video=v6528877", k("twitch", "v6528877"), undefined],
  [
    "https://clips.twitch.tv/FaintLightGullWholeWheat",
    k("twitch", "clip/FaintLightGullWholeWheat"),
    undefined,
  ],
  [
    "https://www.twitch.tv/sergeynixon/clip/FaintLightGullWholeWheat",
    k("twitch", "clip/FaintLightGullWholeWheat"),
    undefined,
  ],
  [
    "https://www.twitch.tv/clip/FaintLightGullWholeWheat",
    k("twitch", "clip/FaintLightGullWholeWheat"),
    undefined,
  ],
  [
    "https://www.twitch.tv/collections/o9zZer3IQBhTJw",
    undefined,
    { kind: "playlist", key: k("twitch", "collections/o9zZer3IQBhTJw") },
  ],
  ["https://vk.com/video-77521_162222515", k("vk", "-77521_162222515"), undefined],
  [
    "https://vk.com/videos-77521?z=video-77521_162222515%2Fclub77521",
    k("vk", "-77521_162222515"),
    undefined,
  ],
  [
    "https://vkvideo.ru/video_ext.php?oid=-77521&id=162222515&hash=87b046504ccd8bfa",
    k("vk", "-77521_162222515"),
    undefined,
  ],
  [
    "https://vkvideo.ru/playlist/-51890028_-2",
    undefined,
    { kind: "playlist", key: k("vk", "-51890028_playlist_-2") },
  ],
  ["https://www.nicovideo.jp/watch/sm9", k("niconico", "sm9"), undefined],
  ["https://nico.ms/sm9", k("niconico", "sm9"), undefined],
  ["https://www.nicovideo.jp/watch/1173108780", undefined, undefined],
  ["https://live.nicovideo.jp/watch/lv339533123", k("niconico", "lv339533123"), undefined],
  [
    "https://www.nicovideo.jp/user/805442/series/1",
    undefined,
    { kind: "playlist", key: k("niconico", "series/1") },
  ],
  ["https://nico.ms/series/1", undefined, { kind: "playlist", key: k("niconico", "series/1") }],
  [
    "https://www.nicovideo.jp/mylist/27411728",
    undefined,
    { kind: "playlist", key: k("niconico", "mylist/27411728") },
  ],
  [
    "https://www.nicovideo.jp/user/805442",
    undefined,
    { kind: "channel", key: k("niconico", "user/805442") },
  ],
  [
    "https://rumble.com/vdmum1-moose-the-dog-helps-girls-dig-a-snow-fort.html",
    k("rumble", "vdmum1"),
    undefined,
  ],
  ["https://rumble.com/vDMUM1?key=value", k("rumble", "vdmum1"), undefined],
  ["https://rumble.com/embed/v5pv5f", k("rumble", "embed/v5pv5f"), undefined],
  ["https://www.patreon.com/posts/episode-166-of-743933", k("patreon", "743933"), undefined],
  ["https://www.patreon.com/creation?hid=743933", k("patreon", "743933"), undefined],
  [
    "https://www.patreon.com/m/4767637/posts",
    undefined,
    { kind: "channel", key: k("patreon", "campaigns/4767637") },
  ],
  ["https://nebula.tv/videos/the-logistics-of-d-day-landing-craft", undefined, undefined],
  [
    "https://odysee.com/@BrodieRobertson:5/apple-is-tracking-everything-you-do-on:e",
    undefined,
    undefined,
  ],
  [
    "https://odysee.com/@chan:5/name:0123456789abcdef0123456789abcdef01234567",
    k("odysee", "0123456789abcdef0123456789abcdef01234567"),
    undefined,
  ],
  [
    "https://www.dailymotion.com/video/x5kesuj_office-christmas-party-review",
    k("dailymotion", "x5kesuj"),
    undefined,
  ],
  ["https://dai.ly/x5kesuj", k("dailymotion", "x5kesuj"), undefined],
  ["https://www.dailymotion.com/embed/video/x5kesuj", k("dailymotion", "x5kesuj"), undefined],
  [
    "https://www.dailymotion.com/player/xf7zn.html?video=x5kesuj",
    k("dailymotion", "x5kesuj"),
    undefined,
  ],
  [
    "https://www.dailymotion.com/playlist/xv4bw_nqtv_sport",
    undefined,
    { kind: "playlist", key: k("dailymotion", "playlist/xv4bw") },
  ],
  [
    "https://www.arte.tv/fr/videos/088501-000-A/mexico-stealing-petrol-to-survive/",
    k("arte", "088501-000-A"),
    undefined,
  ],
  ["https://www.arte.tv/de/videos/088501-000-A/", k("arte", "088501-000-A"), undefined],
  [
    "https://www.arte.tv/de/videos/RC-014123/arte-reportage/",
    undefined,
    { kind: "playlist", key: k("arte", "RC-014123") },
  ],
  [
    "https://www.zdf.de/video/magazine/heute-journal-104/heute-journal-vom-19-12-2021-100",
    k("zdf", "heute-journal-vom-19-12-2021-100"),
    undefined,
  ],
  [
    "https://www.zdf.de/nachrichten/heute-journal/heute-journal-vom-19-12-2021-100.html",
    k("zdf", "heute-journal-vom-19-12-2021-100"),
    undefined,
  ],
  [
    "https://www.bbc.co.uk/iplayer/episode/b054fn09/ad/news-sheffield",
    k("bbc", "b054fn09"),
    undefined,
  ],
  ["https://www.bbc.co.uk/programmes/b039g8p7", k("bbc", "b039g8p7"), undefined],
  ["https://www.bbc.co.uk/sounds/play/w3ct5rgx", k("bbc", "w3ct5rgx"), undefined],
  [
    "https://www.bbc.co.uk/iplayer/episodes/b094m5t9/doctor-foster",
    undefined,
    { kind: "show", key: k("bbc", "episodes/b094m5t9") },
  ],
  [
    "https://archive.org/details/XD300-23_68HighlightsAResearchCntAugHumanIntellect",
    k("archive", "XD300-23_68HighlightsAResearchCntAugHumanIntellect"),
    undefined,
  ],
  [
    "https://archive.org/details/Election_Ads/Commercial-JFK1960ElectionAdCampaignJingle.mpg",
    k("archive", "Election_Ads/Commercial-JFK1960ElectionAdCampaignJingle.mpg"),
    undefined,
  ],
  [
    "https://kick.com/xqc/videos/8dd97a8d-e17f-48fb-8bc3-565f88dbc9ea",
    k("kick", "8dd97a8d-e17f-48fb-8bc3-565f88dbc9ea"),
    undefined,
  ],
  [
    "https://kick.com/xqc?clip=clip_01GYXVB5Y8PWAPWCWMSBCFB05X",
    k("kick", "clip_01GYXVB5Y8PWAPWCWMSBCFB05X"),
    undefined,
  ],
  [
    "https://kick.com/mxddy/clips/clip_01GYXVB5Y8PWAPWCWMSBCFB05X",
    k("kick", "clip_01GYXVB5Y8PWAPWCWMSBCFB05X"),
    undefined,
  ],
  [
    "https://www.douyin.com/video/6961737553342991651",
    k("douyin", "6961737553342991651"),
    undefined,
  ],
] as const)("%s names %o, its list %o", (link, item, list) => {
  const r = names(link);
  expect([r.item, r.list]).toEqual([item, list]);
  expect(r.names).toBe(list === undefined ? "item" : "list");
});
// A page these rules name nothing at is keyed by its path, as the generic
// site keys it, but under its site: a channel whose listing reports only
// its name (Rumble's, Twitch's videos).  An archive.org identifier never
// starts with `/` or holds a `#`, so no id is a path or a key within a
// list.
it.each([
  ["https://rumble.com/c/Styxhexenhammer666", "rumble", "/c/Styxhexenhammer666"],
  ["https://www.twitch.tv/shroomztv/videos", "twitch", "/shroomztv/videos"],
  ["https://archive.org/details/%2Fetc", "archive", "/details/%2Fetc"],
  ["https://archive.org/details/a%23b", "archive", "/details/a%23b"],
  // A VK article, not a page of videos.
  ["https://vk.com/@mobidevices", "vk", "/@mobidevices"],
] as const)("%s is %s's, keyed by its path", (link, site, id) => {
  expect(names(link)).toEqual({ names: "item", item: { site, id }, list: undefined });
});
// A channel's own link that is its live stream names nothing, as
// YouTube's `/live` does: each broadcast is an item of its own.  So does
// a site's sign-in page, where a share link may lead someone signed out,
// so a share is never taken for it.
it.each([
  "https://www.twitch.tv/shroomztv",
  "https://player.twitch.tv/?channel=shroomztv",
  "https://kick.com/xqc",
  "https://live.bilibili.com/22",
  "https://www.facebook.com/login/?next=https%3A%2F%2Fwww.facebook.com%2Fshare%2Fv%2F1AbCdEfGh%2F",
])("%s names no item until its probe", (link) => {
  expect(names(link)).toEqual({ names: "item", item: undefined, list: undefined });
});
// A channel page that names its owner by a name it may change is keyed by
// the id its listing reports (hand-written ids, in each site's form, from
// yt-dlp's listings: patreon.py's campaign, vk.py's `<owner>_<section>`,
// lbry.py's channel claim).
it.each([
  ["https://www.patreon.com/dissonancepod/posts", "80642", k("patreon", "campaigns/80642")],
  ["https://www.patreon.com/c/dissonancepod", "80642", k("patreon", "campaigns/80642")],
  ["https://vk.com/video/@mobidevices", "-17892518_all", k("vk", "videos/-17892518_all")],
  ["https://vkvideo.ru/@mobidevices", "-17892518_all", k("vk", "videos/-17892518_all")],
  [
    "https://odysee.com/@BrodieRobertson:5",
    "5fbfcf517d3df749bd032a44c1946b2baa738ecb",
    k("odysee", "channels/5fbfcf517d3df749bd032a44c1946b2baa738ecb"),
  ],
] as const)("%s is keyed by the id its listing reports", (link, account, key) => {
  expect(rules.listKeyOf(link, false)).toBeUndefined();
  expect(rules.listKeyOf(link, false, account)).toEqual(key);
});
it.each([
  ["b23.tv", "bilibili"],
  ["fb.watch", "facebook"],
  ["space.bilibili.com", "bilibili"],
  ["clips.twitch.tv", "twitch"],
  ["m.facebook.com", "facebook"],
  ["vkvideo.ru", "vk"],
  ["sp.nicovideo.jp", "niconico"],
  ["nebula.tv", "nebula"],
  ["lbry.tv", "odysee"],
  ["touch.dailymotion.com", "dailymotion"],
  ["bbc.com", "bbc"],
] as const)("%s is %s's site", (host, site) => {
  expect(rules.keyOf(host)).toBe(site);
});
// A short link names what it shares only once its probe follows it.
it.each([
  "https://b23.tv/AbCdEf1",
  "https://fb.watch/AbCdEf1/",
  "https://www.facebook.com/share/v/1AbCdEfGh/",
  "https://www.facebook.com/share/r/1AbCdEfGh/",
])("%s names what it shares by no key of its own", (link) => {
  expect(names(link)).toEqual({ names: "item", item: undefined, list: undefined });
});

// A list no rule names, keyed by its path: alike however it is linked.
it.each([
  ["https://www.deviantart.com/Jo/favourites/", "https://deviantart.com/jo/favourites"],
  ["https://www.tumblr.com/Jo/tagged/cats", "https://tumblr.com/jo/tagged/cats"],
  ["https://www.tumblr.com/blog/Jo/tagged/cats", "https://tumblr.com/blog/jo/tagged/cats"],
  ["https://imgur.com/user/Jo/favorites/", "https://imgur.com/user/jo/favorites"],
  [
    "https://www.pixiv.net/en/users/4242/bookmarks/artworks/",
    "https://pixiv.net/users/4242/bookmarks/artworks",
  ],
  ["https://www.pixivision.net/en/a/12345", "https://pixivision.net/a/12345"],
  ["https://jo.tumblr.com/tagged/cats", "https://www.tumblr.com/Jo/tagged/cats"],
  ["https://www.tumblr.com/blog/view/Jo/tagged/cats", "https://tumblr.com/jo/tagged/cats"],
  // A folder's title, which its id names whatever it is renamed.
  [
    "https://imgur.com/user/Jo/favorites/folder/12345/a-title",
    "https://imgur.com/user/jo/favorites/folder/12345",
  ],
  [
    "https://www.deviantart.com/Jo/favourites/12345/a-title/",
    "https://deviantart.com/jo/favourites/12345/a-title",
  ],
  [
    "https://mangadex.org/title/0B7E1C5E-1111-2222-3333-444455556666/a-manga?tab=art",
    "https://mangadex.org/title/0b7e1c5e-1111-2222-3333-444455556666?tab=art",
  ],
  ["https://www.tumblr.com/jo/archive", "https://jo.tumblr.com/page/2"],
  [
    "https://mangadex.org/title/0B7E1C5E-1111-2222-3333-444455556666?tab=art",
    "https://mangadex.org/title/0b7e1c5e-1111-2222-3333-444455556666?tab=art",
  ],
])("%s keys as %s", (a, b) => {
  const key = (l: string) => {
    const r = rules.recognize(l);
    return r._tag === "link" ? r.list?.key : undefined;
  };
  expect(key(a)).toBeDefined();
  expect(key(a)).toEqual(key(b));
});

// Every listing gallery-dl walks on a gallery site is taken and keyed apart
// (see docs/adr/0010-items-keyed-by-site-id.md), checked against gallery-dl's own example link for each of its
// extractors there: `captured/gallerydl-extractors.json`, recorded from
// the pinned gallery-dl by `capture-extractors.ts`.  Each example's
// placeholders get a value its site's links take, and `others` another.
const captured = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "captured", "gallerydl-extractors.json"), "utf8"),
) as { readonly version: string; readonly exit: number; readonly stdout: ReadonlyArray<string> };
const placeholders: { readonly [placeholder: string]: readonly [string, string] } = {
  // Mixed case, so a key that folds a name's case is exercised.
  HANDLE: ["JoPix.bsky.social", "AnnArt.bsky.social"],
  USER: ["JoPix", "AnnArt"],
  BLOG: ["SomeBlog", "OtherBlog"],
  NAME: ["cats", "dogs"],
  TAG: ["cats", "dogs"],
  QUERY: ["cats", "dogs"],
  UERY: ["cats", "dogs"], // sic: gallery-dl's Imgur search example
  SUBREDDIT: ["pics", "aww"],
  TITLE: ["a-title", "b-title"],
  COLLECTION: ["faves", "best"],
  EXT: ["jpg", "png"],
  ID: ["3kabc", "9xyzq"],
};
// The sample ids gallery-dl's examples carry, each with another: a
// different id names a different list or post.
const samples: { readonly [sample: string]: string } = {
  "12345": "67890",
  "01234567-89ab-cdef-0123-456789abcdef": "fedcba98-7654-3210-fedc-ba9876543210",
  a1b2c3d4e5f6g7h8i9j0: "z9y8x7w6v5u4t3s2r1q0",
  "1970/01/01": "1971/02/03",
};
const extractorExamples = (() => {
  const out: Array<{ readonly extractor: string; readonly example: string }> = [];
  let extractor: string | undefined;
  for (const line of captured.stdout) {
    const c = /^Category: (\S+) - Subcategory: (\S+)$/.exec(line);
    if (c !== null) extractor = `${c[1]}/${c[2]}`;
    const e = /^Example : (\S+)$/.exec(line);
    if (e !== null && extractor !== undefined) out.push({ extractor, example: e[1]! });
  }
  return out;
})();
// A sample id's places in a link, never inside a longer token.
const sampleAt = (id: string) => new RegExp(`(?<![A-Za-z0-9])${id}(?![A-Za-z0-9])`, "g");
// An example with its placeholders filled, the one `varied` from its other
// value: a placeholder everywhere, a sample id at its `at`-th place alone.
// `lower`: the user's, blog's and handle's values in lower case.  MangaDex's
// examples share one sample id, which no chapter and manga share: a chapter
// gets one of its own.
const filled = (
  extractor: string,
  example: string,
  varied?: { readonly part: string; readonly at: number },
  lower = false,
) => {
  let link = example.replace(/\b[A-Z]{2,}\b/g, (p) => {
    const v = placeholders[p]?.[p === varied?.part ? 1 : 0] ?? p;
    return lower && ["USER", "BLOG", "HANDLE"].includes(p) ? v.toLowerCase() : v;
  });
  if (varied !== undefined && samples[varied.part] !== undefined) {
    let i = 0;
    link = link.replace(sampleAt(varied.part), (m) =>
      i++ === varied.at ? samples[varied.part]! : m,
    );
  }
  return extractor === "mangadex/chapter" ? link.replace("456789abcdef", "000000000001") : link;
};
it("every listing gallery-dl walks on a gallery site is taken by the site and keyed apart from every other", () => {
  // Captured from the gallery-dl Arroxy pins, and in full.
  const pins = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, "..", "..", "..", "scripts", "tools", "pins.json"),
      "utf8",
    ),
  ) as { readonly "gallery-dl": { readonly version: string } };
  expect([captured.version, captured.exit]).toEqual([pins["gallery-dl"].version, 0]);
  expect(extractorExamples.length).toBeGreaterThan(100);
  const siteOf = (category: string) => (category === "twitter" ? "x" : category);
  // On another host than its site's links: a CDN.
  const elsewhere = ["twitter/image"];
  // Share links, which name what they share only once their probe follows
  // them.
  const shares = ["pixiv/me", "reddit/redirect"];
  // A Bluesky post its link names by its author's handle, keyed only once
  // its probe answers, by its author's DID (see docs/adr/0010-items-keyed-by-site-id.md).
  const byHandle = ["bluesky/post"];
  // One list, or one post, by two of gallery-dl's links.  A DeviantArt
  // profile is its gallery as the adapter walks it (`PROFILE_LISTINGS` in
  // gallerydl.ts).
  const same = [
    ["deviantart/gallery", "deviantart/user"],
    ["imgur/album", "imgur/gallery"],
  ];
  // What may key alike with another value: a post's owner or slug, which
  // its id alone names, and a file's extension, one image whatever it is.
  const owned = [
    "deviantart/deviation",
    "reddit/submission",
    "tumblr/post",
    "twitter/tweet",
    "twitter/quotes",
  ];
  const free = (extractor: string, placeholder: string) =>
    placeholder === "EXT" ||
    (owned.includes(extractor) &&
      placeholders[placeholder] !== undefined &&
      placeholder !== "ID") ||
    // A slug the site ignores, its id naming the list whatever it is renamed.
    (["mangadex/author", "mangadex/list"].includes(extractor) && placeholder === "NAME") ||
    (extractor === "imgur/favorite-folder" && placeholder === "TITLE");
  // An account's page is keyed by the account's own id its listing
  // reports (see docs/adr/0010-items-keyed-by-site-id.md): here an id each user's or handle's value stands for,
  // whatever its case.
  const accountIn = (link: string) => {
    const name = [...placeholders["HANDLE"]!, ...placeholders["USER"]!].find((n) =>
      link.toLowerCase().includes(n.toLowerCase()),
    );
    return name === undefined ? undefined : `id-${name.toLowerCase()}`;
  };
  const keyOf = (extractor: string, link: string) => {
    const r = rules.recognize(link);
    if (r._tag !== "link" || r.site !== siteOf(extractor.split("/")[0]!)) return "off";
    const key =
      r.list?.key ??
      r.item ??
      (r.list === undefined ? undefined : rules.listKeyOf(link, false, accountIn(link)));
    return key === undefined ? undefined : `${key.site}/${key.id}`;
  };
  const off: Array<string> = [];
  const unnamed: Array<string> = [];
  const unchanged: Array<string> = [];
  const caseApart: Array<string> = [];
  const byKey = new Map<string, Array<string>>();
  for (const { extractor, example } of extractorExamples) {
    const k = keyOf(extractor, filled(extractor, example));
    if (k === "off") off.push(extractor);
    else if (k === undefined) unnamed.push(extractor);
    else {
      byKey.set(k, [...(byKey.get(k) ?? []), extractor]);
      // Another value of any one placeholder, or of a sample id at any one
      // of its places, names another list or post.
      const parts = [
        ...[...new Set(example.match(/\b[A-Z]{2,}\b/g) ?? [])]
          .filter((p) => placeholders[p] !== undefined)
          .map((part) => ({ part, at: 0 })),
        ...Object.keys(samples).flatMap((part) =>
          [...example.matchAll(sampleAt(part))].map((_, at) => ({ part, at })),
        ),
      ];
      for (const v of parts)
        if (!free(extractor, v.part) && keyOf(extractor, filled(extractor, example, v)) === k)
          unchanged.push(`${extractor} ${v.part}#${v.at}`);
      // A user's, blog's or handle's name in any case keys alike.
      if (keyOf(extractor, filled(extractor, example, undefined, true)) !== k)
        caseApart.push(extractor);
    }
  }
  expect(off.toSorted()).toEqual(elsewhere);
  expect(unnamed.toSorted()).toEqual([...byHandle, ...shares]);
  expect(unchanged).toEqual([]);
  // Pixiv's sketches keep their name's case, as no rule names them.
  expect(caseApart).toEqual(["pixiv/sketch"]);
  expect([...byKey.values()].filter((e) => e.length > 1).map((e) => e.toSorted())).toEqual(same);
});

// The sites that take a sign-in lead with the popular ones, in Explore's
// Home's order, YouTube first, and go on by name.
it("orders the sites that take a sign-in most popular first, then by name", () => {
  const user = siteRules({ fixture: false });
  const name = (site: string) => user.names.find((n) => n.site === site)!.name;
  const ranked = user.popular.map((p) => p.site).filter((s) => user.signInSites.includes(s));
  expect(ranked[0]).toBe("youtube");
  expect(user.signInSites.slice(0, ranked.length)).toEqual(ranked);
  const rest = user.signInSites.slice(ranked.length).map(name);
  expect(rest).toEqual(rest.toSorted((a, b) => a.localeCompare(b, "en")));
});

// A site whose downloader signs in only with a token, which release 1's
// sign-in can't give, is told so by name.
it.effect("a downloader's token-only sign-in error is that failure, naming the site", () =>
  Effect.gen(function* () {
    const { probe, call, finish } = yield* setup;
    yield* probe("a", "https://example.org/a");
    expect(
      yield* finish(yield* call, {
        error: {
          _tag: "engine_error",
          code: "token_sign_in_not_supported_yet",
          class: { _tag: "final" },
        },
      }),
    ).toMatchObject({
      e: {
        _tag: "failed",
        failure: { code: "token_sign_in_not_supported_yet", params: { site: "example.org" } },
      },
    });
  }),
);

// Their downloaders sign in with a token or a password and read no cookie
// (gallery-dl 1.32.21's pixiv, Tumblr and Bluesky extractors), which
// release 1's sign-in can't give, so no sign-in is offered for them.
it("offers no sign-in for the sites that only a token or a password signs in to", () => {
  const user = siteRules({ fixture: false });
  for (const site of ["pixiv", "tumblr", "bluesky"]) {
    expect(user.signInSites).not.toContain(site);
    expect(user.names.map((n) => n.site)).toContain(site);
  }
  expect(user.signInSites).toContain("reddit");
});

// A user's core has no fixture site: asked by key, as a sign-in
// written for "fixture" or a single-label host's link asks, it answers as
// for any other host, with none of the fixture rule's hosts, sign-in page,
// session cookies or SponsorBlock, and serves no name for it; asked
// by link, it names the generic site.
it("a core without the fixture site answers its key and its links as any other host's", () => {
  const user = siteRules({ fixture: false });
  expect(user.signInSites).not.toContain("fixture");
  expect(user.names.map((n) => n.site)).not.toContain("fixture");
  expect(user.names).toContainEqual({
    site: "youtube",
    name: "YouTube",
    home: "https://youtube.com/",
  });
  expect(user.hostsOf("fixture")).toEqual(["fixture"]);
  expect(user.signInPageOf("fixture")).toBe("https://fixture/");
  expect(user.sessionCookiesOf("fixture")).toEqual([]);
  expect(user.sponsorBlockCovers("fixture")).toBe(false);
  expect(user.recognize("http://fixture.test/item/a")).toMatchObject({ site: "fixture.test" });
  // Nor its siblings.
  expect(user.names.map((n) => n.site)).not.toContain("fixture-b");
  expect(user.recognize("http://b.fixture.test/item/a")).toMatchObject({ site: "b.fixture.test" });
  expect(user.recognize("http://brambleclips.video/item/a")).toMatchObject({
    site: "brambleclips.video",
  });
});

// A dev or test core has seven siblings of the fixture site, each a site of
// its own by either of the hosts the fixture site serves it on, with its own
// sign-in.
it("a core with the fixture site knows each sibling the fixture site serves as a site of its own, by its own host and its shown one", () => {
  const dev = siteRules({ fixture: true });
  expect(dev.recognize(fixtureSite.link("a"))).toMatchObject({ site: "fixture" });
  expect(fixtureSite.SIBLINGS).toHaveLength(7);
  for (const s of fixtureSite.SIBLINGS)
    for (const host of [s.host, s.shown])
      expect(dev.recognize(fixtureSite.link("a", host))).toMatchObject({ site: s.site });
  expect(dev.names).toContainEqual({
    site: "fixture-b",
    name: "Bramble Clips",
    home: "https://b.fixture.test/",
  });
  expect(dev.signInSites).toContain("fixture-d");
  expect(dev.signInPageOf("fixture-d")).toBe("http://d.fixture.test/account");
  expect(dev.hostsOf("fixture-d")).toEqual(["d.fixture.test", "dunmoorfilms.video"]);
});

// A host of one label, as on a home network, belongs to the generic site
// even when it spells a known site's key: its links get none of that site's
// hosts, sign-in page, session cookies or SponsorBlock, and a key typed
// as the link keys it names it again.
it.each([
  ["http://youtube/watch?v=abcdefghijk", "youtube"],
  ["http://fixture/clip", "fixture"],
  ["http://nas:8080/movie.mkv", "nas"],
] as const)("%s belongs to the generic site for its host %s, never a known site", (link, host) => {
  const r = rules.recognize(link);
  if (r._tag !== "link") throw new Error(`not a link: ${link}`);
  expect(r.site).not.toBe(host);
  expect(rules.names.map((n) => n.site)).not.toContain(r.site);
  expect(rules.hostsOf(r.site)).toEqual([host]);
  expect(rules.signInPageOf(r.site)).toBe(`https://${host}/`);
  expect(rules.sessionCookiesOf(r.site)).toEqual([]);
  expect(rules.sponsorBlockCovers(r.site)).toBe(false);
  expect(rules.keyOf(r.site)).toBe(r.site);
  expect(rules.recognize(link.replace(`//${host}`, `//${host}.`))).toMatchObject({ site: r.site });
});

// A share link is its site's, naming what it shares by no key of its own:
// the share's id is the sharer's, which would key two people's shares of one
// post apart.  Pixiv's short link is a user's.  Reddit's share links,
// which its rules would name nothing at anyway, show theirs as their probe
// follows them (below).  Hand-written links, in the forms Instagram's and
// Pixiv's share links take.
it.each([
  ["https://pixiv.me/jopix", "pixiv", "list"],
  ["https://www.instagram.com/share/BAbcDeF123", "instagram", "item"],
  ["https://www.instagram.com/share/p/BAbcDeF123/", "instagram", "item"],
  ["https://www.instagram.com/share/reel/BAbcDeF123/", "instagram", "item"],
  // TikTok's short links, in the forms gallery-dl's `vmpost` takes.
  ["https://vm.tiktok.com/ZMabc123/", "tiktok", "item"],
  ["https://vt.tiktok.com/ZSabc123/", "tiktok", "item"],
  ["https://www.tiktok.com/t/ZTabc123/", "tiktok", "item"],
] as const)("%s is %s's, naming the %s it shares by no key of its own", (link, site, named) => {
  expect(rules.recognize(link)).toMatchObject({ _tag: "link", site });
  expect(names(link)).toEqual({
    names: named,
    item: undefined,
    list: named === "list" ? { kind: "gallery" } : undefined,
  });
});

// The probe of a share link follows its redirects on the route, one request
// per hop, and the downloader probes what they lead to, without its
// trackers, keyed as that post or user; anonymous, each request
// is a browser's navigation, as Reddit refuses a client that names none and
// Instagram redirects nothing else.  Hand-written
// answers, modeled on Reddit's and `pixiv.me`'s to a plain request on
// 2026-11-09: 403 from Reddit with no User-Agent, else a 301 to the post with
// share and utm params, and a 301 from `pixiv.me` to the user's page; the
// hop to `www.` and the 302 are made up.  Plain-HTTP links, so the proxy
// reads each request.
it.effect(
  "a share link's probe follows its redirects as a browser and is keyed as the post or list it shares",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const ytd = yield* Queue.unbounded<Call>();
      const { set, probe, end } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
        { ...fake(ytd), id: "yt-dlp", claims: () => "no" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      const share = "http://www.reddit.com/u/jo/s/abc456GHIJ";
      const post = "https://www.reddit.com/r/pics/comments/abc123/a_title/";
      api.answers.push(
        { status: 301, headers: { location: share } },
        { status: 301, headers: { location: `${post}?share_id=Xy&utm_source=share` } },
      );
      expect(yield* probe("a", "http://reddit.com/u/jo/s/abc456GHIJ")).toEqual({
        _tag: "started",
      });
      // Followed, the probe of the post is a request of its own, spaced.
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "http://reddit.com/u/jo/s/abc456GHIJ");
      const c = yield* Queue.take(gdl);
      expect(c.link).toBe(post);
      yield* Deferred.succeed(c.end, probed(post));
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: { site: "reddit", id: "abc123" } } },
      });
      const user = "https://www.pixiv.net/users/4242";
      api.answers.push({ status: 302, headers: { location: user } });
      yield* probe("b", "http://pixiv.me/jopix");
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      yield* probe("b", "http://pixiv.me/jopix");
      const d = yield* Queue.take(gdl);
      expect(d.link).toBe(user);
      const header: ListHeader = { link: user, kind: "gallery", newestFirst: true };
      yield* Deferred.succeed(d.end, {
        _tag: "probed",
        probed: { offer: { ...offerOf(user), list: header }, data: {} },
        appliedAtSite: [],
      });
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "done", value: { item: { site: "pixiv", id: "users/4242" } } },
      });
      // Instagram follows a share only for a browser's navigation: a plain
      // request gets 200 and no redirect, one with Firefox's or gallery-dl's
      // navigation headers (`Sec-Fetch-Mode: navigate` with `-Site` and
      // `-Dest`, whose values differed) a 302 to the post with an `igsh`
      // param (measured 2026-11-16, `/share/<id>`, signed in and anonymous).
      // Every hop here is checked against Firefox's whole navigation below.
      const insta = "https://www.instagram.com/p/C6q-XdvsU5v/";
      api.answers.push({ status: 302, headers: { location: `${insta}?igsh=MWQ1ZGUxMzBkMA==` } });
      yield* probe("c", "http://www.instagram.com/share/BACiUUUYQV");
      expect(yield* end).toMatchObject({
        task: "c",
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      yield* probe("c", "http://www.instagram.com/share/BACiUUUYQV");
      // Signed out, Instagram's order gives its posts to yt-dlp.
      const i = yield* Queue.take(ytd);
      expect(i.link).toBe(insta);
      yield* Deferred.succeed(i.end, probed(insta));
      expect(yield* end).toMatchObject({
        task: "c",
        e: { _tag: "done", value: { item: { site: "instagram", id: "C6q-XdvsU5v" } } },
      });
      expect(api.asked).toEqual([
        "reddit.com/u/jo/s/abc456GHIJ",
        "www.reddit.com/u/jo/s/abc456GHIJ",
        "pixiv.me/jopix",
        "www.instagram.com/share/BACiUUUYQV",
      ]);
      for (const agent of api.agents) expect(agent).toMatch(/^Mozilla\/5\.0 .* Firefox\/\d+\.0$/);
      expect(api.heard.map(firefoxSent)).toEqual(Array(4).fill(firefoxNavigates));
    }),
);

// Bug: a share link's probe was keyed by the share link until its attempt
// followed it, so two shares of one post probed at once both asked the
// site, and neither was answered from the other's offer.
// Hand-written answers, as in the test above.
it.effect(
  "two shares of one post probed at once ask the downloader once: the second, once followed, waits on the first's lead and takes its offer",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end } = yield* setupWith(undefined, [{ ...fake(gdl), id: "gallery-dl" }]);
      const api = yield* proxiedSite;
      set.route = api.route;
      const post = "https://www.reddit.com/r/pics/comments/abc123/a_title/";
      api.answers.push(
        { status: 301, headers: { location: `${post}?share_id=A` } },
        { status: 301, headers: { location: `${post}?share_id=B` } },
      );
      yield* probe("a", "http://www.reddit.com/u/jo/s/aaa111AAAA");
      expect(
        yield* Effect.raceFirst(end, Effect.as(Queue.take(gdl), "probed before its follow ended")),
      ).toMatchObject({ task: "a", e: { _tag: "hold", hold: { code: "pacing" } } });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      yield* probe("a", "http://www.reddit.com/u/jo/s/aaa111AAAA");
      const c = yield* Queue.take(gdl);
      yield* TestClock.adjust("1 minute");
      yield* probe("b", "http://www.reddit.com/u/kim/s/bbb222BBBB");
      expect(
        yield* Effect.raceFirst(end, Effect.as(Queue.take(gdl), "the downloader asked again")),
      ).toMatchObject({ task: "b", e: { _tag: "hold", hold: { code: "looking_up" } } });
      yield* Deferred.succeed(c.end, probed(post));
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
      // Offered again, it starts from the post it followed to.
      expect(yield* probe("b", "http://www.reddit.com/u/kim/s/bbb222BBBB")).toEqual({
        _tag: "ended",
      });
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "done", value: { item: { site: "reddit", id: "abc123" } } },
      });
      expect(api.asked).toEqual([
        "www.reddit.com/u/jo/s/aaa111AAAA",
        "www.reddit.com/u/kim/s/bbb222BBBB",
      ]);
      expect(yield* Queue.size(gdl)).toBe(0);
    }),
);

// A share only the sign-in can follow, as a site may show a share only to
// its members: the post it leads to is probed signed in, as the
// same item, never anonymous first.  Hand-written answers.
it.effect(
  "a share followed only after switching to the sign-in probes what it leads to signed in",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, push } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      yield* push("reddit", [
        { name: "reddit_session", value: "s3cret", domain: ".reddit.com", path: "/" },
      ]);
      const post = "https://www.reddit.com/r/pics/comments/abc123/a_title/";
      api.answers.push({ status: 200 }, { status: 301, headers: { location: post } });
      const share = "http://www.reddit.com/r/pics/s/abc456GHIJ";
      const paced = { e: { _tag: "hold", hold: { code: "pacing" } } };
      // Anonymous, the share gives no redirect: the step switches to the
      // sign-in, whose request waits out the site's spacing.
      yield* probe("a", share);
      expect(yield* end).toMatchObject(paced);
      yield* TestClock.adjust("1 hour");
      // Followed signed in; the post's probe, a request of its own, waits too.
      yield* probe("a", share);
      expect(yield* end).toMatchObject(paced);
      yield* TestClock.adjust("1 hour");
      yield* probe("a", share);
      const c = yield* Queue.take(gdl);
      expect(c.link).toBe(post);
      expect(c.run.cookies).toBeDefined();
      // Anonymous, then as the sign-in.
      expect(api.cookies).toEqual([undefined, "reddit_session=s3cret"]);
    }),
);

// Signed in, a share link goes as its sign-in: its cookies and the browser
// they came from, where the sign-in says, still as
// a browser's navigation, which Instagram asks signed in too; one its
// site answers with no redirect even then, and again anonymously, fails
// with a code of its own.  Hand-written answers.
it.effect(
  "a signed-in share link is followed with its sign-in's cookies and browser, and fails where its site gives no redirect",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, finish, push, signInSettings } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      signInSettings.use = "always";
      yield* push(
        "reddit",
        [{ name: "reddit_session", value: "s3cret", domain: ".reddit.com", path: "/" }],
        "Mozilla/5.0 (pushed)",
      );
      const post = "https://www.reddit.com/r/pics/comments/abc123/a_title/";
      api.answers.push({ status: 301, headers: { location: post } });
      yield* probe("a", "http://www.reddit.com/r/pics/s/abc456GHIJ");
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 hour"); // past the account's spacing
      yield* probe("a", "http://www.reddit.com/r/pics/s/abc456GHIJ");
      const followed = yield* Queue.take(gdl);
      expect(followed.link).toBe(post);
      yield* finish(followed, { ok: probed(post) });
      expect(api.agents).toEqual(["Mozilla/5.0 (pushed)"]);
      expect(api.cookies).toEqual(["reddit_session=s3cret"]);
      expect(api.heard.map(firefoxSent)).toEqual([
        withCookie(firefoxNavigates, "reddit_session=s3cret"),
      ]);
      yield* TestClock.adjust("1 hour"); // past the account's spacing
      api.answers.push({ status: 200 }, { status: 200 });
      yield* probe("b", "http://www.reddit.com/r/pics/s/zzz999YYYY");
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute"); // past the site's spacing, anonymous
      yield* probe("b", "http://www.reddit.com/r/pics/s/zzz999YYYY");
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "failed", failure: { code: "share_not_followed" } },
      });
    }),
);

// A share link its site answers with no redirect while signed in, where
// the site can be asked whether the sign-in still signs in (as
// Instagram's can): signed out, the sign-in expired, and the share waits for
// a new one rather than failing as a share that leads nowhere; still signed
// in, the share is asked once more anonymously, then fails with its own
// code.  Hand-written answers; the fixture site's account page
// answers 200 signed in.
it.effect(
  "a share link answered with no redirect signed in waits for a new sign-in if its site says it expired, else fails after asking anonymously",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      signInSettings.use = "always";
      const cookies = [
        { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" },
      ];
      yield* push("fixture", cookies);
      api.answers.push({ status: 200 }, { status: 200 }, { status: 200 });
      yield* probe("a", "http://fixture.test/share/abc");
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "failed", failure: { code: "share_not_followed" } },
      });
      expect(api.asked).toEqual([
        "fixture.test/share/abc",
        "fixture.test/account",
        "fixture.test/share/abc",
      ]);
      expect(api.cookies).toEqual(["fixture_session=s3cret", "fixture_session=s3cret", undefined]);
      api.answers.push({ status: 200 }, { status: 401 });
      yield* probe("b", "http://fixture.test/share/def");
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "fixture" } } },
      });
      expect(yield* signIns.record("fixture")).toMatchObject({ state: "expired" });
      expect(yield* Queue.size(gdl)).toBe(0);
    }),
);

// A site may answer its sign-in check in any encoding the request names:
// the fixture site's page saying `"signedOut": true`, gzipped, signs out.
it.effect("a sign-in check reads its site's page in the encoding the site answers it in", () =>
  Effect.gen(function* () {
    const gdl = yield* Queue.unbounded<Call>();
    const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
      { ...fake(gdl), id: "gallery-dl" },
    ]);
    const api = yield* proxiedSite;
    set.route = api.route;
    signInSettings.use = "always";
    yield* push("fixture", [
      { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" },
    ]);
    api.answers.push(
      { status: 200 },
      {
        status: 200,
        headers: { "content-encoding": "gzip" },
        raw: zlib.gzipSync('{"signedOut": true}'),
      },
    );
    yield* probe("a", "http://fixture.test/share/abc");
    expect(yield* end).toMatchObject({
      task: "a",
      e: { _tag: "hold", hold: { code: "sign_in", params: { site: "fixture" } } },
    });
    expect(api.asked).toEqual(["fixture.test/share/abc", "fixture.test/account"]);
    expect(yield* signIns.record("fixture")).toMatchObject({ state: "expired" });
    expect(yield* Queue.size(gdl)).toBe(0);
  }),
);

// A "still signed in?" request its site answers with neither yes nor no,
// such as a 503, says nothing about the sign-in: the step backs off and the
// sign-in stays, never expired by a site that was down or rate-limiting.
// Hand-written answers; the fixture site's account page answers 200 signed
// in and 401 signed out.
it.effect("a sign-in check its site answers with an error backs off and keeps the sign-in", () =>
  Effect.gen(function* () {
    const gdl = yield* Queue.unbounded<Call>();
    const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
      { ...fake(gdl), id: "gallery-dl" },
    ]);
    const api = yield* proxiedSite;
    set.route = api.route;
    signInSettings.use = "always";
    yield* push("fixture", [
      { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" },
    ]);
    api.answers.push({ status: 200 }, { status: 503 });
    yield* probe("a", "http://fixture.test/share/abc");
    expect(yield* end).toMatchObject({
      task: "a",
      e: { _tag: "hold", hold: { code: "backoff" } },
    });
    // Asked, not switched: no anonymous attempt follows the check.
    expect(api.asked).toEqual(["fixture.test/share/abc", "fixture.test/account"]);
    expect(yield* signIns.record("fixture")).toMatchObject({ state: "signed_in" });
  }),
);

// A site asking a signed-in account to confirm it's a person, as Instagram
// redirects to its challenge page, holds the step until the person
// confirms at the site, which changes its sign-in, or a while passes; the
// sign-in is kept, never asked "still signed in?" or switched from, and Try
// now never passes it.  An anonymous attempt has no account to
// confirm: it takes the ladder to the sign-in.
it.effect(
  "a site asking the account to confirm it's a person holds the signed-in step, keeping its sign-in, until the sign-in changes or an hour passes",
  () =>
    Effect.gen(function* () {
      const { set, keys, probe, call, finish, push, signIns } = yield* setupWith(
        undefined,
        (calls) => [{ ...fake(calls), id: "gallery-dl" }],
      );
      const api = yield* proxiedSite;
      set.route = api.route;
      const sid = { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" };
      yield* push("fixture", [sid]);
      const check = { error: failing({ _tag: "account_check" }) };
      yield* probe("a", "http://fixture.test/p/1");
      const anonymous = yield* call;
      expect(anonymous.run.cookies).toBeUndefined();
      // Not held: the probe goes on signed in at once.
      yield* Deferred.fail(anonymous.end, check.error);
      const signed = yield* call;
      expect(signed.run.cookies).toBeDefined();
      const { e } = yield* finish(signed, check);
      expect(e).toMatchObject({
        _tag: "hold",
        hold: { code: "account_check", params: { site: "fixture" }, tryNow: false },
      });
      const hold = e._tag === "hold" ? e.hold : undefined;
      expect((hold?.until ?? 0) - (hold?.since ?? 0)).toBe(60 * 60 * S);
      expect(api.asked).toEqual([]);
      expect(yield* signIns.record("fixture")).toMatchObject({ state: "signed_in" });
      // Confirming in Explore brings the site's cookies anew.
      keys.length = 0;
      yield* push("fixture", [{ ...sid, value: "fresh" }]);
      expect(woke(keys, e)).toBe(true);
    }),
);

// The person confirms at the site in the browser the sign-in comes from,
// which tells no one it changed, so the step asks again as a wait for the
// browser does, five minutes on; while the check is ignored the wait doubles,
// up to the hour, so a signed-in request every few minutes never spends the
// account.  An Explore or a file's sign-in keeps its hour.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a browser", "browser", [5, 10, 20, 40, 60, 60]],
  ["Explore", "explore", [60, 60]],
  ["a file", "file", [60, 60]],
] as const)(
  "a site asking an account %s gives to confirm it's a person holds the step by its source's waits",
  ([, source, minutes]) =>
    Effect.gen(function* () {
      const { set, probe, call, finish, signInSettings, browser, push } = yield* setupWith(
        undefined,
        (calls) => [{ ...fake(calls), id: "gallery-dl" }],
      );
      const api = yield* proxiedSite;
      set.route = api.route;
      const sid = { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" };
      if (source === "browser") {
        signInSettings.mode = "browser";
        signInSettings.browser = { name: "firefox", profile: "Work" };
        browser.cookies = [sid];
      } else if (source === "explore") yield* push("fixture", [sid]);
      else {
        const file = path.join(tempFolder("sites"), "cookies.txt");
        fs.writeFileSync(file, cookiesTxt([sid]));
        signInSettings.cookiesFile = file;
      }
      const check = { error: failing({ _tag: "account_check" }) };
      const waits: Array<number> = [];
      yield* probe("a", "http://fixture.test/p/1");
      const anonymous = yield* call;
      yield* Deferred.fail(anonymous.end, check.error);
      let signed = yield* call;
      for (const _ of minutes) {
        const { e } = yield* finish(signed, check);
        expect(e).toMatchObject({ _tag: "hold", hold: { code: "account_check" } });
        const hold = e._tag === "hold" ? e.hold : undefined;
        const wait = (hold?.until ?? 0) - (hold?.since ?? 0);
        waits.push(wait / (60 * S));
        yield* TestClock.adjust(`${wait / S} seconds`);
        yield* probe("a", "http://fixture.test/p/1");
        signed = yield* call;
      }
      expect(waits).toEqual(minutes);
    }),
);

// The ladder of account checks and a step's network backoffs are separate
// counts, and the checks start over when the sign-in changes, as it does when
// the person confirms at the site.
it.effect(
  "a browser sign-in's account checks and a step's network backoffs wait apart, and a changed sign-in starts the checks over",
  () =>
    Effect.gen(function* () {
      const { set, probe, call, finish, signInSettings, browser } = yield* setupWith(
        undefined,
        (calls) => [{ ...fake(calls), id: "gallery-dl" }],
      );
      const api = yield* proxiedSite;
      set.route = api.route;
      signInSettings.mode = "browser";
      signInSettings.browser = { name: "firefox", profile: "Work" };
      const sid = { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" };
      browser.cookies = [sid];
      const link = "http://fixture.test/p/1";
      const backoff = { error: failing({ _tag: "backoff" }) };
      const check = { error: failing({ _tag: "account_check" }) };
      const seconds = (r: { readonly e: { readonly _tag: string } }) => {
        const hold = (r.e as { hold?: Hold }).hold;
        return ((hold?.until ?? 0) - (hold?.since ?? 0)) / S;
      };
      const again = (wait: number) =>
        Effect.andThen(TestClock.adjust(`${wait} seconds`), probe("a", link));
      // Two network backoffs first, then the check: 5 minutes, not the third rung.
      yield* probe("a", link);
      expect(seconds(yield* finish(yield* call, backoff))).toBe(5);
      yield* again(5);
      expect(seconds(yield* finish(yield* call, backoff))).toBe(30);
      yield* again(30);
      const anonymous = yield* call;
      yield* Deferred.fail(anonymous.end, check.error);
      expect(seconds(yield* finish(yield* call, check))).toBe(300);
      yield* again(300);
      expect(seconds(yield* finish(yield* call, check))).toBe(600);
      yield* again(600);
      expect(seconds(yield* finish(yield* call, check))).toBe(1200);
      // A network error after the checks takes its own third rung, not one
      // the checks climbed.
      yield* again(1200);
      expect(seconds(yield* finish(yield* call, backoff))).toBe(120);
      yield* again(120);
      // The person confirms in the browser: the sign-in changes, and the
      // checks start over at 5 minutes.
      browser.cookies = [{ ...sid, value: "confirmed" }];
      yield* TestClock.adjust("2 minutes");
      yield* probe("a", link);
      expect(seconds(yield* finish(yield* call, check))).toBe(300);
    }),
);

// "Still signed in?" opens the site's page as the sign-in's browser opens
// a link, so a site that answers a script otherwise answers it as it would
// the user.
it.effect(
  "a sign-in check opens its site's page as Firefox opens a link, with the sign-in's cookies and browser",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, push, signInSettings } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      signInSettings.use = "always";
      yield* push(
        "fixture",
        [{ name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" }],
        "Mozilla/5.0 (pushed)",
      );
      api.answers.push({ status: 200 }, { status: 503 });
      yield* probe("a", "http://fixture.test/share/abc");
      yield* end;
      expect(api.asked).toEqual(["fixture.test/share/abc", "fixture.test/account"]);
      expect(firefoxSent(api.heard[1]!)).toEqual(
        withCookie(firefoxNavigates, "fixture_session=s3cret"),
      );
      expect(api.agents[1]).toBe("Mozilla/5.0 (pushed)");
    }),
);

// A Cloudflare challenge, as its `cf-mitigated` header marks
// one, refuses the client, never the account.  At a share's hop it holds a
// sign-in with no user agent for a sign-in with one (why user_agent), sending nothing more;
// answering "still signed in?", it neither backs the step off for good nor
// expires the sign-in; and an attempt's own client-bound error never asks.
// Hand-written answers; the fixture site's account page is its check.
it.effect(
  "a challenge at a share's hop or at the sign-in check is the client's: waits for a sign-in with a user agent, which the same cookies with one pass, no backoff, no check asked",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      const cf = { "cf-mitigated": "challenge" };
      yield* push("fixture", [
        { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" },
      ]);
      // Anonymous at the hop.
      api.answers.push({ status: 403, headers: cf });
      yield* probe("a", "http://fixture.test/share/abc");
      expect(yield* end).toMatchObject({
        task: "a",
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "fixture", why: "user_agent" } },
        },
      });
      expect(api.asked).toEqual(["fixture.test/share/abc"]);
      // Signed in, the hop answered with no redirect: the check meets a challenge.
      signInSettings.use = "always";
      api.answers.push({ status: 200 }, { status: 403, headers: cf });
      yield* probe("b", "http://fixture.test/share/def");
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "hold", hold: { code: "sign_in", params: { why: "user_agent" } } },
      });
      expect(yield* signIns.record("fixture")).toMatchObject({ state: "signed_in" });
      // Offered again, a sign-in still without one sends nothing.
      yield* TestClock.adjust("1 minute");
      expect(yield* probe("b", "http://fixture.test/share/def")).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { why: "user_agent" } },
      });
      expect(api.asked).toEqual([
        "fixture.test/share/abc",
        "fixture.test/share/def",
        "fixture.test/account",
      ]);
      // The same cookies, now with their browser's user agent, go out: the
      // wait was for the browser, not another account.
      yield* push(
        "fixture",
        [{ name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" }],
        "Firefox/150",
      );
      api.answers.push({ status: 404 });
      expect(yield* probe("b", "http://fixture.test/share/def")).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({ task: "b", e: { _tag: "gone" } });
      // With its browser's user agent, a challenge at the hop asks no check:
      // the step goes on anonymous.
      yield* TestClock.adjust("1 minute");
      api.asked.length = 0;
      api.answers.push({ status: 403, headers: cf }, { status: 403, headers: cf });
      yield* probe("c", "http://fixture.test/share/ghi");
      // Not "the account can't see this": the account was never asked.
      expect(yield* end).toMatchObject({
        task: "c",
        e: { _tag: "hold", hold: { code: "sign_in", params: { why: "refused" } } },
      });
      expect(api.asked).toEqual(["fixture.test/share/ghi", "fixture.test/share/ghi"]);
    }),
);

// A sign-in check its site answers with a challenge says nothing of the
// account: a step left with no identity to switch to waits for a sign-in
// (why refused), never as an account without access, and the account may
// go out again, as a challenge passes.
// Hand-written answers; the fixture site's account page is its check.
it.effect(
  "a step whose sign-in check meets a challenge waits for a sign-in as refused, never no_access, and never bars its account",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, finish, push } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      yield* push(
        "fixture",
        [{ name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" }],
        "Firefox/150",
      );
      const link = "http://fixture.test/item/abc";
      yield* probe("a", link);
      // Refused anonymous, it goes on at once as the sign-in.
      yield* Deferred.fail(
        (yield* Queue.take(gdl)).end,
        failing({ _tag: "downloader", why: "refused" }),
      );
      const signed = yield* Queue.take(gdl);
      expect(signed.run.cookies).toBeDefined();
      api.answers.push({ status: 403, headers: { "cf-mitigated": "challenge" } });
      expect(
        yield* finish(signed, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "fixture", why: "refused" } } },
      });
      expect(api.asked).toEqual(["fixture.test/account"]);
      yield* TestClock.adjust("1 minute");
      expect(yield* probe("a", link)).toEqual({ _tag: "started" });
      expect((yield* Queue.take(gdl)).run.cookies).toBeDefined();
    }),
);

// What a share link's site answers in place of a redirect to what it
// shares: no redirect, as Instagram answers an anonymous visitor
// (2026-11-09), asks for another identity, so with no sign-in it waits for
// one; a redirect to a page that is no post, such as the
// account's home or, as Reddit answers a dead share (2026-11-09), its
// subreddit, fails the probe with a code of its own, never probed as a
// list; a removed share
// is gone; a refusal asks for another identity, so with no sign-in it waits
// for one; a site that is down is backed off, and a rate limit is a
// cooldown, both of which lift.  Hand-written answers.
it.effect(
  "a share link leading to no post fails, refused or answered with no redirect waits for a sign-in, removed is gone, and down or rate-limited holds",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end } = yield* setupWith(undefined, [{ ...fake(gdl), id: "gallery-dl" }]);
      const api = yield* proxiedSite;
      set.route = api.route;
      const answered = (
        task: string,
        status: number,
        location?: string,
        link = `http://www.reddit.com/r/pics/s/${task}000000000`,
      ) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute"); // past the site's spacing
          api.answers.push({
            status,
            ...(location === undefined ? {} : { headers: { location } }),
          });
          yield* probe(task, link);
          return yield* end;
        });
      const notFollowed = { e: { _tag: "failed", failure: { code: "share_not_followed" } } };
      expect(yield* answered("a", 200)).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in" } },
      });
      expect(yield* answered("f", 301, "https://www.reddit.com/")).toMatchObject(notFollowed);
      expect(yield* answered("g", 307, "https://www.reddit.com/r/pics/")).toMatchObject(
        notFollowed,
      );
      // A user's short link that leads to a post leads to no user.
      expect(
        yield* answered("h", 301, "https://www.pixiv.net/artworks/123", "http://pixiv.me/jopix"),
      ).toMatchObject(notFollowed);
      expect(yield* answered("b", 404)).toMatchObject({ e: { _tag: "gone" } });
      expect(yield* answered("c", 403)).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in" } },
      });
      expect(yield* answered("e", 503)).toMatchObject({
        e: { _tag: "hold", hold: { code: "backoff" } },
      });
      expect(yield* answered("d", 429)).toMatchObject({
        e: { _tag: "hold", hold: { code: "cooldown" } },
      });
      expect(yield* Queue.size(gdl)).toBe(0);
    }),
);

// A share its site answered with no redirect, as Instagram
// answers a visitor, gave no reason: on a site whose sign-in is Off it
// waits for a sign-in (why unknown), which turning the sign-in on brings.  Hand-written answer.
it.effect(
  "a share link its site gives no redirect waits for a sign-in while its sign-in is Off",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, signInSettings } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      signInSettings.mode = "off";
      api.answers.push({ status: 200 });
      yield* probe("a", "http://www.reddit.com/r/pics/s/a000000000");
      expect(yield* end).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "reddit", why: "unknown" } } },
      });
    }),
);

// The post links gallery-dl's adapter writes from a post's metadata, which
// Sites keys its entries by: hand-written, with the fields each site's
// extractor gives a post (gallery-dl 2026.10.31).
it.each([
  [
    { category: "instagram", post_shortcode: "C0deX_1" },
    { site: "instagram", id: "C0deX_1" },
  ],
  [
    { category: "twitter", tweet_id: "1790000000000000001" },
    { site: "x", id: "1790000000000000001" },
  ],
  [
    { category: "reddit", permalink: "/r/pics/comments/1abcde/a_title/" },
    { site: "reddit", id: "1abcde" },
  ],
  [
    { category: "reddit", id: "1abcde" },
    { site: "reddit", id: "1abcde" },
  ],
  [
    // By its author's DID, whatever their handle (see docs/adr/0010-items-keyed-by-site-id.md).
    {
      category: "bluesky",
      author: { did: "did:plc:abc123", handle: "jo.bsky.social" },
      post_id: "3kabcde",
    },
    { site: "bluesky", id: "did:plc:abc123/3kabcde" },
  ],
  [
    { category: "tumblr", blog_name: "someblog", id: 7123456789 },
    { site: "tumblr", id: "7123456789" },
  ],
  [
    { category: "pixiv", id: 12345678 },
    { site: "pixiv", id: "12345678" },
  ],
  [
    { category: "deviantart", url: "https://www.deviantart.com/jo/art/A-Thing-987654321" },
    { site: "deviantart", id: "987654321" },
  ],
  [
    { category: "imgur", album: { id: "AbCdEfG" } },
    { site: "imgur", id: "a/AbCdEfG" },
  ],
  [
    { category: "imgur", id: "XyZ1234" },
    { site: "imgur", id: "XyZ1234" },
  ],
] as const)("the adapter's link for the post %o keys to its own id", (meta, item) => {
  const link = postLinkOf(meta);
  expect(link === undefined ? undefined : names(link).item).toEqual(item);
});

// gallery-dl prints X's ids as JSON numbers past 2^53: its output for a
// real post, captured anonymously on 2026-11-16 (engine-gallerydl's
// test/captured/x-mixed.json, with its command).
it("the adapter's link for a real X post keys to the item it was asked by", () => {
  const asked = "https://x.com/carrotsprout_/status/1577924293023133696";
  const file = path.join(import.meta.dirname, "../../engine-gallerydl/test/captured/x-mixed.json");
  const lines = (JSON.parse(fs.readFileSync(file, "utf8")) as { stdout: ReadonlyArray<string> })
    .stdout;
  const post = lines.flatMap((l) => messageOf(l) ?? []).find((m) => m.type === 2)!;
  const link = postLinkOf(post.kwdict);
  expect(names(asked).item).toBeDefined();
  expect(link === undefined ? undefined : names(link).item).toEqual(names(asked).item);
});

it("a list has one key whichever of its links names it, apart from every other list's", () => {
  const key = (link: string) => names(link).list?.key;
  // One list, several links.
  const same = [
    [
      "https://www.youtube.com/playlist?list=PLxyz",
      "https://music.youtube.com/playlist?list=PLxyz",
      "https://www.youtube.com/embed/videoseries?list=PLxyz",
      "https://music.youtube.com/browse/VLPLxyz",
      "https://www.youtube.com/watch?v=aBcDeFgHiJk&list=PLxyz",
      "https://youtu.be/bCdEfGhIjKl?list=PLxyz",
    ],
    [
      "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
      "https://music.youtube.com/channel/UCfixturewoodAAAAAAAAAAA",
      "https://music.youtube.com/browse/UCfixturewoodAAAAAAAAAAA",
    ],
    [
      "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/videos",
      "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/Videos",
    ],
    [fixtureSite.listLink("pl"), fixtureSite.inListLink("one", "pl")],
  ];
  for (const links of same) {
    const first = key(links[0]!);
    expect(first).toBeDefined();
    for (const l of links) expect(key(l)).toEqual(first);
  }
  // Every other list is another key, and no list's key is an item's.
  const channel = "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA";
  const others = [
    ...same.map((links) => key(links[0]!)),
    key("https://www.youtube.com/playlist?list=PLother"),
    key(`${channel}/shorts`),
    key(`${channel}/search?query=desk`),
    key(`${channel}/search?query=bench`),
    key("https://www.youtube.com/channel/UCotherchannelAAAAAAAAAA"),
    key("https://www.youtube.com/results?search_query=desk+build"),
    key("https://www.youtube.com/results?search_query=desk+build&sp=EgIQAg%253D%253D"),
    key("https://music.youtube.com/search?q=desk+build"),
    key(fixtureSite.listLink("one")),
  ];
  expect(new Set(others.map((k) => JSON.stringify(k))).size).toBe(others.length);
  expect(key(fixtureSite.listLink("one"))).not.toEqual(names(fixtureSite.link("one")).item);
});

// A walk that records what Sites hands it and answers each batch from
// `answers`, `more` once they run out.
const walkOf = (answers: ReadonlyArray<"more" | "enough">, more: Partial<SitesWalk> = {}) => {
  const lists: Array<{ readonly list: ItemKey; readonly header: ListHeader }> = [];
  const batches: Array<{
    readonly rows: ReadonlyArray<WalkRow>;
    readonly cursor: Json;
    readonly applied: ReadonlyArray<string>;
    readonly unrecognized: number;
  }> = [];
  const walk: SitesWalk = {
    filters: [],
    list: (list, header) => Effect.sync(() => void lists.push({ list, header })),
    entries: (rows, cursor, applied, unrecognized) =>
      Effect.sync(() => {
        batches.push({ rows, cursor, applied, unrecognized });
        return answers[batches.length - 1] ?? "more";
      }),
    ...more,
  };
  return { walk, lists, batches };
};
const small = (id: string) => fixtureSite.item(id, 1024);
// A fixture playlist of the items `ids`, two rows a page.
const playlistOf = (id: string, ids: ReadonlyArray<string>): fixtureSite.List => ({
  id,
  kind: "playlist",
  title: `Fixture ${id}`,
  entries: ids.map((item) => ({ item, title: `Fixture ${item}` })),
});
// The list pages the site served.
const pages = (site: fixtureSite.Site) => site.requests.filter((r) => r.startsWith("GET /list/"));
const SIX = ["a", "b", "c", "d", "e", "f"];

it.effect(
  "a walk gets its list's key, then each batch keyed, with the filters applied at the site, until enough",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf(SIX.map(small), [playlistOf("pl", SIX)]);
      const { set, probe, end } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      // The fixture downloader takes a position range at the site, never a title.
      const filters: ReadonlyArray<Filter> = [
        { field: "position", op: "at_least", value: 2 },
        { field: "position", op: "at_most", value: 6 },
        { field: "title", op: "matches", value: "Fixture" },
      ];
      const w = walkOf(["more", "enough"], { filters });
      expect(yield* probe("a", fixtureSite.listLink("pl"), { walk: w.walk })).toEqual({
        _tag: "started",
      });
      const ended = yield* end;
      const key = names(fixtureSite.listLink("pl")).list?.key;
      expect(w.lists).toEqual([
        {
          list: key,
          header: expect.objectContaining({ link: fixtureSite.listLink("pl"), kind: "playlist" }),
        },
      ]);
      const row = (id: string, position: number) => ({
        leadsTo: { site: "fixture", id },
        isList: false,
        position,
        link: fixtureSite.link(id),
        title: `Fixture ${id}`,
      });
      expect(w.batches.map((b) => b.rows)).toEqual([
        [row("b", 2), row("c", 3)],
        [row("d", 4), row("e", 5)],
      ]);
      expect(w.batches.map((b) => b.applied)).toEqual([["position"], ["position"]]);
      // Told enough, it asked for no further page, and ended with the list's offer.
      expect(pages(site)).toEqual(["GET /list/pl?from=2", "GET /list/pl?from=4"]);
      expect(ended).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: key, offer: { list: { kind: "playlist" } } } },
      });
    }),
);

it.effect(
  "a defect in either of a walk's handlers fails its step as the core's, never a backoff",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf(SIX.map(small), [playlistOf("pl", SIX)]);
      const { set, probe, end } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      const bug = (where: string) => Effect.die(new Error(`the walk's bug in ${where}`));
      const broken: ReadonlyArray<readonly [string, Partial<SitesWalk>]> = [
        ["list", { list: () => bug("list") }],
        ["entries", { entries: () => bug("entries") }],
      ];
      for (const [where, handlers] of broken) {
        yield* probe(where, fixtureSite.listLink("pl"), { walk: walkOf([], handlers).walk });
        expect(yield* end).toMatchObject({
          task: where,
          e: {
            _tag: "failed",
            failure: {
              code: "engine_error",
              params: { engine: "arroxy", output: expect.stringContaining(`bug in ${where}`) },
            },
          },
        });
      }
      // Each stopped the listing at its first page, where it broke.
      expect(pages(site)).toEqual(["GET /list/pl?from=1", "GET /list/pl?from=1"]);
    }),
);

it.effect(
  "without a walk a link naming an item in a list gets the item, with one the list; a list's link without one gets the list's offer",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf(SIX.map(small), [playlistOf("pl", SIX)]);
      const { set, probe, end } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      const key = names(fixtureSite.listLink("pl")).list?.key;
      yield* probe("a", fixtureSite.link("a"));
      const item = yield* end;
      // Without a walk, the item in the list is the item, which its fresh offer answers.
      expect(yield* probe("b", fixtureSite.inListLink("a", "pl"))).toEqual({ _tag: "ended" });
      expect(yield* end).toEqual({ task: "b", e: item.e });
      // With one, the list is walked, asking for no filter at the site.
      const w = walkOf(["enough"]);
      expect(yield* probe("c", fixtureSite.inListLink("a", "pl"), { walk: w.walk })).toEqual({
        _tag: "started",
      });
      expect(yield* end).toMatchObject({ task: "c", e: { _tag: "done", value: { item: key } } });
      expect(w.lists.map((l) => l.list)).toEqual([key]);
      expect(w.batches.map((b) => b.applied)).toEqual([[]]);
      // A list's link with no walk gives the list's offer, nothing listed.
      expect(yield* probe("d", fixtureSite.listLink("pl"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({
        task: "d",
        e: { _tag: "done", value: { item: key, offer: { list: { kind: "playlist" } } } },
      });
    }),
);

// A list probed signed in only after its anonymous probe was refused
// says its list needed the sign-in; a row its listing gave whole says
// nothing of its own item, which its own probe would find out.
it.effect(
  "a list walked signed in after a refusal says it needed the sign-in, and a listed row's whole offer never does",
  () =>
    Effect.gen(function* () {
      const { set, probe, call, finish, push } = yield* setup;
      set.gentle = "off";
      yield* push("youtube", [{ name: "SID", value: "v", domain: ".youtube.com", path: "/" }]);
      const playlist = "https://www.youtube.com/playlist?list=PLxyz";
      const w = walkOf([]);
      yield* probe("a", playlist, { walk: w.walk });
      yield* finish(yield* call, { error: failing({ _tag: "downloader", why: "refused" }) });
      yield* TestClock.adjust("1 minute");
      yield* probe("a", playlist, { walk: w.walk });
      const c = yield* call;
      expect(c.run.cookies).toBeDefined();
      const report = c.report as ProbeReport;
      const header: ListHeader = { link: playlist, kind: "playlist", newestFirst: false };
      yield* report.list(header);
      const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      const whole = (probed(video) as Extract<Probe, { _tag: "probed" }>).probed;
      yield* report.entries([{ link: video, isList: false, position: 1, probed: whole }], {
        position: 1,
      });
      const done = yield* finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...whole.offer, link: playlist, list: header }, data: {} },
          appliedAtSite: [],
        },
      });
      expect((done.e as { value: Probed }).value.offer.signInNeeded).toBe(true);
      expect(w.batches[0]!.rows[0]!.probed?.offer.signInNeeded).toBeUndefined();
    }),
);

// An account's own list, such as YouTube's Watch Later or liked
// videos, exists only for the account: asked anonymously, YouTube answers
// that it doesn't exist (yt-dlp 2026.10.26: `WL: YouTube said: The
// playlist does not exist.`), which would end it as removed at its site.
// So it goes out as the site's sign-in from its first attempt, and neither
// its probe nor its fetch switches away; a video in it is the video's own
// and starts anonymous.  Hand-written answers.
it.effect(
  "an account's own list goes out only as the site's sign-in: it waits for one, also while its sign-in is Off, its probe and fetch are never asked anonymously, and a video in it starts anonymous",
  () =>
    Effect.gen(function* () {
      const { set, probe, fetch, call, finish, push, signInSettings } = yield* setup;
      set.gentle = "off";
      const watchLater = "https://www.youtube.com/playlist?list=WL";
      // No attempt starts: the probe answers with the hold at once.
      for (const [task, list] of [
        ["wl", watchLater],
        ["ll", "https://www.youtube.com/playlist?list=LL"],
        ["lm", "https://www.youtube.com/playlist?list=LM"],
        ["vllm", "https://music.youtube.com/browse/VLLM"],
        ["vlwl", "https://music.youtube.com/browse/VLWL"],
      ] as const)
        expect([list, yield* probe(task, list)]).toMatchObject([
          list,
          { _tag: "hold", hold: { code: "sign_in", params: { site: "youtube" } } },
        ]);
      // Another site's own list alike: Vimeo's Watch Later.
      expect(yield* probe("vimeo-wl", "https://vimeo.com/watchlater")).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "vimeo" } },
      });
      signInSettings.mode = "off";
      // No attempt starts: the probe answers with the hold at once.
      expect(yield* probe("off", watchLater)).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "youtube", why: "own_list" } },
      });
      signInSettings.mode = "auto";
      // With its browser's user agent, so a refusal of the client below is
      // the site's, not a sign-in missing one (needs_user_agent).
      yield* push(
        "youtube",
        [{ name: "SID", value: "v", domain: ".youtube.com", path: "/" }],
        "Firefox/150",
      );
      const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa&list=WL";
      yield* probe("video", video);
      const v = yield* call;
      expect(v.run.cookies).toBeUndefined();
      yield* finish(v, { ok: probed(video) });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      yield* probe("list", watchLater);
      const p = yield* call;
      expect(p.run.cookies).toBeDefined();
      const whole = (probed(video) as Extract<Probe, { _tag: "probed" }>).probed;
      const header: ListHeader = { link: watchLater, kind: "watch_later", newestFirst: false };
      const listed = yield* finish(p, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...whole.offer, link: watchLater, list: header }, data: {} },
          appliedAtSite: [],
        },
      });
      // Its offer says it needs the sign-in, as one a refusal switched does.
      const { offer, fetchData: data } = (listed.e as { value: Probed }).value;
      expect(offer.signInNeeded).toBe(true);
      // A refusal of the client asks no "still signed in?": with no
      // anonymous identity to switch to, the step holds for another sign-in,
      // never probing again.
      const refused = { error: failing({ _tag: "downloader", why: "bot_check" }) };
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      yield* fetch("list", "youtube", data);
      const f = yield* call;
      expect(f.run.cookies).toBeDefined();
      expect(yield* finish(f, refused)).toMatchObject({
        task: "list",
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "youtube", why: "refused" } },
        },
      });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      yield* probe("again", watchLater);
      expect(yield* finish(yield* call, refused)).toMatchObject({
        task: "again",
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "youtube", why: "refused" } },
        },
      });
    }),
);

it.effect(
  "a walk's cursor reaches the downloader; rows lead to their recognized keys, one naming nothing is left out and counted, and a row's whole offer answers its item's probe",
  () =>
    Effect.gen(function* () {
      const { probe, call, end, finish } = yield* setup;
      const playlist = "https://www.youtube.com/playlist?list=PLxyz";
      const cursor = { position: 40, id: "zzzzzzzzzzz" };
      const w = walkOf([], { cursor });
      expect(yield* probe("a", playlist, { walk: w.walk })).toEqual({ _tag: "started" });
      const c = yield* call;
      expect(c.walk).toEqual({ filters: [], cursor });
      const report = c.report as ProbeReport;
      const header: ListHeader = { link: playlist, kind: "playlist", newestFirst: false };
      yield* report.list(header);
      const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      const whole = (probed(video) as Extract<Probe, { _tag: "probed" }>).probed;
      const tab = "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/videos";
      const answer = yield* report.entries(
        [
          { link: video, isList: false, position: 1, title: "A", probed: whole },
          { link: "https://www.youtube.com/clip/UgkxNothing", isList: false, position: 2 },
          { link: tab, isList: true, position: 3, listKind: "tab", tab: "videos" },
        ],
        { position: 3 },
      );
      expect(answer).toBe("more");
      expect(w.lists).toEqual([{ list: yt("PLxyz"), header }]);
      expect(w.batches).toEqual([
        {
          rows: [
            {
              leadsTo: yt("aaaaaaaaaaa"),
              isList: false,
              position: 1,
              link: video,
              title: "A",
              probed: {
                item: yt("aaaaaaaaaaa"),
                offer: whole.offer,
                fetchData: expect.objectContaining({ downloader: "fake", data: {} }),
              },
            },
            {
              leadsTo: names(tab).list?.key,
              isList: true,
              position: 3,
              link: tab,
              listKind: "tab",
              tab: "videos",
            },
          ],
          cursor: { position: 3 },
          applied: [],
          unrecognized: 1,
        },
      ]);
      const done = yield* finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...whole.offer, link: playlist, list: header }, data: {} },
          appliedAtSite: [],
        },
      });
      expect(done).toMatchObject({ task: "a", e: { _tag: "done", value: { item: yt("PLxyz") } } });
      // The row's offer answers its item's probe, with no request.
      expect(yield* probe("b", "https://youtu.be/aaaaaaaaaaa")).toEqual({ _tag: "ended" });
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "done", value: { item: yt("aaaaaaaaaaa"), offer: whole.offer } },
      });
    }),
);

it.effect(
  "a listing whose header's link names no list fails, the downloader's and the site rules' mismatch",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const playlist = "https://www.youtube.com/playlist?list=PLxyz";
      const w = walkOf([]);
      yield* probe("a", playlist, { walk: w.walk });
      const c = yield* call;
      const report = c.report as ProbeReport;
      const clip = "https://www.youtube.com/clip/UgkxNothing";
      // The downloader is stopped as it reports the header.
      const listed = yield* Effect.exit(
        report.list({ link: clip, kind: "playlist", newestFirst: false }),
      );
      expect(listed._tag).toBe("Failure");
      expect(
        yield* finish(c, {
          ok: { _tag: "probed", probed: { offer: {}, data: {} }, appliedAtSite: [] },
        }),
      ).toMatchObject({
        task: "a",
        e: {
          _tag: "failed",
          failure: { code: "engine_error", params: { engine: "fake", output: clip } },
        },
      });
      expect(w.lists).toEqual([]);
    }),
);

// ---- What fresh offers hold: within a budget, oldest out first, and a
// sweep that lets go of those past when their downloader said they go stale.

const watchLink = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, "x")}`;
// The size a kept result of `probed(link)` takes, as Sites counts it: its
// offer's and its fetch data's JSON.
const keptSize = (e: SiteEnded<unknown>) => {
  const v = (e as { readonly value: Probed }).value;
  return JSON.stringify(v.offer).length + JSON.stringify(v.fetchData).length;
};
// Probes `link` through the fake, a minute after the last request so its
// pacing never holds it, ending it with `answer`: the probe's end.
const probedOnce = (
  h: Effect.Success<ReturnType<typeof setupWith>>,
  task: string,
  link: string,
  answer: Probe = probed(link),
) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe(task, link)).toEqual({ _tag: "started" });
    return yield* h.finish(yield* h.call, { ok: answer });
  });
const sizeOfOne = Effect.gen(function* () {
  const h = yield* setup;
  return keptSize((yield* probedOnce(h, "m", watchLink("m"))).e);
});

it.effect("keeps fresh offers within their budget, letting the oldest go first", () =>
  Effect.gen(function* () {
    const size = yield* sizeOfOne;
    // Room for two.
    const h = yield* setupWith(undefined, undefined, Math.floor(size * 2.5));
    yield* probedOnce(h, "b", watchLink("b"));
    yield* probedOnce(h, "c", watchLink("c"));
    yield* probedOnce(h, "d", watchLink("d"));
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe("c2", watchLink("c"))).toEqual({ _tag: "ended" });
    expect(yield* h.probe("d2", watchLink("d"))).toEqual({ _tag: "ended" });
    expect(yield* h.probe("b2", watchLink("b"))).toEqual({ _tag: "started" });
  }),
);

// An offer missing formats the site streamed only in a form the downloader
// can't read says to try again later, which a kept offer would answer for
// an hour with the same formats missing.
it.effect(
  "keeps no fresh offer the site streamed only in part, so a later probe asks the site",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = watchLink("s");
      const base = probed(link) as Extract<Probe, { _tag: "probed" }>;
      yield* probedOnce(h, "s1", link, {
        ...base,
        probed: { ...base.probed, offer: { ...base.probed.offer, streamedOnly: true } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("s2", link)).toEqual({ _tag: "started" });
    }),
);

it.effect("keeps no fresh offer larger than the whole budget", () =>
  Effect.gen(function* () {
    const size = yield* sizeOfOne;
    const h = yield* setupWith(undefined, undefined, size - 1);
    yield* probedOnce(h, "b", watchLink("b"));
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe("b2", watchLink("b"))).toEqual({ _tag: "started" });
  }),
);

it.effect("sweeps out fresh offers gone stale, so a fresh one older than them stays", () =>
  Effect.gen(function* () {
    const size = yield* sizeOfOne;
    const at = (yield* now) + 3 * 60 * S; // when the stale one is probed, after b and c
    const staleAt = rfc3339(at + 90 * S); // between d's probe and e's
    // Room for three, the stale one's `staleAt` field included.
    const h = yield* setupWith(undefined, undefined, size * 3 + JSON.stringify({ staleAt }).length);
    yield* probedOnce(h, "b", watchLink("b"));
    yield* probedOnce(h, "c", watchLink("c"));
    const stale = probed(watchLink("a"));
    const staling: Probe =
      stale._tag === "probed" ? { ...stale, probed: { ...stale.probed, staleAt } } : stale;
    yield* probedOnce(h, "a", watchLink("a"), staling);
    yield* probedOnce(h, "d", watchLink("d")); // full: the oldest, b, goes
    yield* probedOnce(h, "e", watchLink("e")); // a is stale by now: the sweep lets it go
    yield* TestClock.adjust("1 minute");
    expect(yield* h.probe("c2", watchLink("c"))).toEqual({ _tag: "ended" });
  }),
);

it.effect(
  "a row its listing knows by an id of the list's own leads to that, whatever its link carries",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      // Listings of a feed, a later one with its episode's link carrying
      // another tracking parameter.
      const listing = (task: string, link: string, feed = "https://example.org/feed.xml") =>
        Effect.gen(function* () {
          const header: ListHeader = { link: feed, kind: "feed", newestFirst: true };
          const w = walkOf([]);
          yield* probe(task, feed, { walk: w.walk });
          const c = yield* call;
          const report = c.report as ProbeReport;
          yield* report.list(header);
          yield* report.entries(
            [
              { link, id: "guid-1", isList: false, position: 1 },
              { link: "https://cdn.example.org/ep0.m4a", id: "guid-0", isList: false, position: 2 },
            ],
            { position: 2 },
          );
          yield* finish(c, {
            ok: {
              _tag: "probed",
              probed: { offer: { ...offerOf(feed), list: header }, data: {} },
              appliedAtSite: [],
            },
          });
          return w.batches[0]!.rows;
        });
      const first = yield* listing("a", "https://cdn.example.org/ep1.m4a?src=rss");
      yield* TestClock.adjust("1 minute");
      const second = yield* listing("b", "https://cdn.example.org/ep1.m4a?src=app");
      expect(second[0]!.leadsTo).toEqual(first[0]!.leadsTo);
      expect(first[1]!.leadsTo).not.toEqual(first[0]!.leadsTo);
      // The id is the list's own: another feed's `guid-1` is another item.
      yield* TestClock.adjust("1 minute");
      const other = yield* listing(
        "c",
        "https://cdn.example.org/ep1.m4a?src=rss",
        "https://example.org/other.xml",
      );
      expect(other[0]!.leadsTo).not.toEqual(first[0]!.leadsTo);
      // Its task still goes to the link the listing gave.
      expect(second[0]!.link).toBe("https://cdn.example.org/ep1.m4a?src=app");
    }),
);

// Two rows of one list sharing a link, as two videos of one post, each
// with the whole offer the listing gave: each offer answers the probe for
// its own item, and neither stands for the link's item.
it.effect(
  "a row known by an id of its list's own keeps its offer under that key, answering only its own item's probe",
  () =>
    Effect.gen(function* () {
      const { probe, call, end, finish } = yield* setup;
      const feed = "https://example.org/feed.xml";
      const shared = "https://example.org/post/1";
      const header: ListHeader = { link: feed, kind: "feed", newestFirst: true };
      const titled = (title: string) => ({
        offer: { ...offerOf(shared), catalog: { title } },
        data: {},
      });
      const w = walkOf([]);
      yield* probe("a", feed, { walk: w.walk });
      const c = yield* call;
      const report = c.report as ProbeReport;
      yield* report.list(header);
      yield* report.entries(
        [
          { link: shared, id: "v1", isList: false, position: 1, probed: titled("one") },
          { link: shared, id: "v2", isList: false, position: 2, probed: titled("two") },
        ],
        { position: 2 },
      );
      yield* finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(feed), list: header }, data: {} },
          appliedAtSite: [],
        },
      });
      const [r1, r2] = w.batches[0]!.rows;
      // A listing's offer is what a walk found, so it answers a walk too.
      for (const [task, row, title, walk] of [
        ["b", r1!, "one", undefined],
        ["c", r2!, "two", walkOf([]).walk],
      ] as const) {
        const x = walk === undefined ? { item: row.leadsTo } : { item: row.leadsTo, walk };
        expect(yield* probe(task, shared, x)).toEqual({ _tag: "ended" });
        expect(yield* end).toMatchObject({
          task,
          e: { _tag: "done", value: { item: row.leadsTo, offer: { catalog: { title } } } },
        });
      }
      // The link's own item has no offer kept: its probe asks the site.
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      expect(yield* probe("d", shared)).toEqual({ _tag: "started" });
      yield* finish(yield* call, { ok: probed(shared) });
    }),
);

// Two entries of one post probed at once, each for its own video: neither
// holds on the other, and each keeps its own result.
it.effect(
  "a probe for an item inside its link leads for that item alone and keeps its result under it",
  () =>
    Effect.gen(function* () {
      const { probe, call, end, finish } = yield* setup;
      const shared = "https://example.org/post/1";
      const video = (n: number): ItemKey => ({ site: "example.org", id: `/post/1#v${n}` });
      const titled = (title: string): Probe => ({
        _tag: "probed",
        probed: { offer: { ...offerOf(shared), catalog: { title } }, data: {} },
        appliedAtSite: [],
      });
      expect(yield* probe("a", shared, { item: video(1) })).toEqual({ _tag: "started" });
      const a = yield* call;
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      expect(yield* probe("b", shared, { item: video(2) })).toEqual({ _tag: "started" });
      const b = yield* call;
      expect(yield* finish(a, { ok: titled("one") })).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: video(1) } },
      });
      yield* finish(b, { ok: titled("two") });
      for (const [task, n, title] of [
        ["c", 1, "one"],
        ["d", 2, "two"],
      ] as const) {
        expect(yield* probe(task, shared, { item: video(n) })).toEqual({ _tag: "ended" });
        expect(yield* end).toMatchObject({
          task,
          e: { _tag: "done", value: { item: video(n), offer: { catalog: { title } } } },
        });
      }
      // Neither stands for the link's own item.
      yield* TestClock.adjust("1 minute");
      expect(yield* probe("e", shared)).toEqual({ _tag: "started" });
      yield* finish(yield* call, { ok: probed(shared) });
    }),
);

it.effect(
  "a channel entry named by its handle or an old name leads to that name, each apart; a header by one is refused",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const results = "https://www.youtube.com/results?search_query=fixture";
      const searchHeader: ListHeader = { link: results, kind: "search", newestFirst: false };
      const w = walkOf([]);
      yield* probe("a", results, { walk: w.walk });
      const c = yield* call;
      const report = c.report as ProbeReport;
      yield* report.list(searchHeader);
      const named = [
        "https://www.youtube.com/c/FixtureWood",
        "https://www.youtube.com/user/FixtureWood",
        "https://www.youtube.com/@FixtureWood",
        // YouTube matches a handle in any case.
        "https://www.youtube.com/@fixturewood",
      ];
      yield* report.entries(
        named.map((link, i) => ({ link, isList: true, position: i + 1, listKind: "channel" })),
        { position: 4 },
      );
      const keys = w.batches[0]!.rows.map((r) => JSON.stringify(r.leadsTo));
      expect(keys).toHaveLength(4);
      expect(new Set(keys.slice(0, 3)).size).toBe(3);
      expect(keys[3]).toBe(keys[2]);
      yield* finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(results), list: searchHeader }, data: {} },
          appliedAtSite: [],
        },
      });
      // A listing names its list by the channel's id, never by a name that
      // changes, which would make it a second list.
      yield* TestClock.adjust("1 minute");
      const handle = "https://www.youtube.com/@fixturewood/videos";
      const tabHeader: ListHeader = { link: handle, kind: "tab", newestFirst: true };
      yield* probe("b", handle, { walk: walkOf([]).walk });
      const d = yield* call;
      const refused = yield* Effect.exit((d.report as ProbeReport).list(tabHeader));
      expect(refused._tag).toBe("Failure");
      expect(
        yield* finish(d, {
          ok: {
            _tag: "probed",
            probed: { offer: { ...offerOf(handle), list: tabHeader }, data: {} },
            appliedAtSite: [],
          },
        }),
      ).toMatchObject({
        task: "b",
        e: { _tag: "failed", failure: { code: "engine_error", params: { output: handle } } },
      });
    }),
);

// An account's page named by its name is keyed by the account's own id its
// listing reports (see docs/adr/0010-items-keyed-by-site-id.md), the walk's list and the probe's alike, so a
// renamed account's profile stays one list.
it.effect(
  "a profile named by its name is walked as an account's page, keyed by the account its listing reports",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const profile = "https://x.com/Jo";
      const header: ListHeader = {
        link: profile,
        kind: "gallery",
        newestFirst: true,
        account: "44196397",
      };
      const w = walkOf([]);
      expect(yield* h.probe("a", profile, { walk: w.walk })).toEqual({ _tag: "started" });
      const c = yield* h.gdl;
      // The downloader is told it walks an account's page, which names its
      // account even when it lists nothing.
      expect(c.walk?.account).toBe(true);
      yield* (c.report as ProbeReport).list(header);
      expect(w.lists.map((l) => l.list)).toEqual([{ site: "x", id: "44196397" }]);
      expect(
        yield* h.finish(c, {
          ok: {
            _tag: "probed",
            probed: { offer: { ...offerOf(profile), list: header }, data: {} },
            appliedAtSite: [],
          },
        }),
      ).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: { site: "x", id: "44196397" } } },
      });
    }),
);

// A list row its listing gave whole, as a profile's mixed post, carries
// that listing to the walk of the post in the same task, which lists it
// once with no request; its videos' offers answer their entry probes as any
// listed row's do; another task lists the post afresh.
it.effect(
  "a walk takes a nested list its listing gave whole once with no request, in its own task and epoch only, whatever another probe kept, counting rows it left out, and its videos' entry probes too",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const sub = "https://www.reddit.com/r/pics/";
      const postLink = "https://www.reddit.com/r/pics/comments/1cd/two/";
      const postHeader: ListHeader = { link: postLink, kind: "post", newestFirst: false };
      const video: Entry = {
        link: postLink,
        id: "m2vid",
        isList: false,
        position: 1,
        probed: { offer: { ...offerOf(postLink), catalog: { title: "two" } }, data: {} },
      };
      const w = walkOf([]);
      expect(yield* h.probe("a", sub, { walk: w.walk })).toEqual({ _tag: "started" });
      const c = yield* h.gdl;
      // A subreddit is no account's page.
      expect(c.walk).not.toHaveProperty("account");
      const report = c.report as ProbeReport;
      const subHeader: ListHeader = { link: sub, kind: "gallery", newestFirst: true };
      yield* report.list(subHeader);
      yield* report.entries(
        [
          {
            link: postLink,
            isList: true,
            listKind: "post",
            position: 1,
            listed: {
              probed: { offer: { ...offerOf(postLink), list: postHeader }, data: {} },
              // And a row that leads nowhere Arroxy downloads.
              entries: [video, { link: "ftp://files.test/a", isList: false, position: 2 }],
              cursor: { position: 1 },
            },
          },
        ],
        { position: 1 },
      );
      expect(w.batches[0]!.rows[0]).not.toHaveProperty("listed");
      yield* h.finish(c, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(sub), list: subHeader }, data: {} },
          appliedAtSite: [],
        },
      });
      yield* TestClock.adjust("1 minute");
      // Another task, even first, walks the post afresh.
      expect(yield* h.probe("b", postLink, { walk: walkOf([]).walk })).toEqual({
        _tag: "started",
      });
      const b = yield* h.gdl;
      expect(b.link).toBe(postLink);
      yield* h.finish(b, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(postLink), list: postHeader }, data: {} },
          appliedAtSite: [],
        },
      });
      // And the offer another task's probe of the post as an item finds is
      // kept beside the listing, never in its place.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", postLink)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, {
        ok: { _tag: "probed", probed: { offer: offerOf(postLink), data: {} }, appliedAtSite: [] },
      });
      // So does a restart of the task that listed it, in its next epoch.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", postLink, { walk: walkOf([]).walk, epoch: 2 })).toEqual({
        _tag: "started",
      });
      yield* h.finish(yield* h.gdl, {
        ok: {
          _tag: "probed",
          probed: { offer: { ...offerOf(postLink), list: postHeader }, data: {} },
          appliedAtSite: [],
        },
      });
      // The post's walk in the task that listed it: at once, nothing asked.
      const post = walkOf([]);
      expect(yield* h.probe("a", postLink, { walk: post.walk })).toEqual({ _tag: "ended" });
      expect(yield* h.gdlAsked).toBe(0);
      expect(post.lists).toEqual([{ list: { site: "reddit", id: "1cd" }, header: postHeader }]);
      expect(post.batches.map((b) => b.rows.map((r) => r.leadsTo))).toEqual([
        [{ site: "reddit", id: "1cd#m2vid" }],
      ]);
      expect(post.batches.map((b) => b.unrecognized)).toEqual([1]);
      expect(yield* h.end).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: { site: "reddit", id: "1cd" } } },
      });
      // Its video's entry probe is answered from the listing too.
      expect(yield* h.probe("a", postLink, { item: { site: "reddit", id: "1cd#m2vid" } })).toEqual({
        _tag: "ended",
      });
      expect(yield* h.end).toMatchObject({
        e: { _tag: "done", value: { item: { site: "reddit", id: "1cd#m2vid" } } },
      });
      // Once: walked again, the post isn't answered from the listing.
      expect(yield* h.probe("a", postLink, { walk: walkOf([]).walk })).not.toEqual({
        _tag: "ended",
      });
    }),
);

// ---- Sign-ins (ARCHITECTURE.md, Sign-ins): who an attempt goes out as,
// against the fixture site's sign-in wall through the fixture downloader,
// with the real Sign-ins fed by pushes.

// An item only a signed-in request sees, or only these accounts.
const gated = (id: string, signIn: true | ReadonlyArray<string> = true): fixtureSite.Item => ({
  ...fixtureSite.item(id),
  signIn,
});
// What the fixture site served to a signed-in request: each path and account.
const signedPaths = (site: fixtureSite.Site) => [...site.signedIn];

it.effect(
  "a step that meets a sign-in wall goes out once as the site's sign-in, waiting for one until a push brings it",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([gated("gated")]);
      const { set, probe, end, push, keys } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      // Anonymous first: the wall switches the step to the sign-in at once,
      // and as the site has none, it waits, for a person, on "site signed in".
      yield* probe("a", fixtureSite.link("gated"));
      const held = (yield* end).e;
      expect(held).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "fixture" }, startNow: false, tryNow: false },
      });
      expect(held._tag === "hold" && held.hold.until).toBe(undefined);
      yield* push("fixture", [site.signIn("alice")]);
      expect(woke(keys, held)).toBe(true);
      expect(yield* probe("a", fixtureSite.link("gated"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { fetchData: { identity: "signed_in" } } },
      });
      expect(signedPaths(site)).toEqual(["/item/gated alice"]);
    }),
);

// A site whose sign-in is Off never goes out signed in, whatever start
// signed in says, and a sign-in wall there waits for a sign-in (why
// sign_in), which comes once its sign-in is turned on.
it.effect(
  "a site whose sign-in is Off goes out anonymous though its downloads start signed in, and holds a sign-in wall for a sign-in",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([gated("gated"), fixtureSite.item("open")]);
      const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
        fixture,
      ]);
      set.route = viaProxy(site);
      yield* push("fixture", [site.signIn("alice")]);
      yield* signIns.write("fixture", { use: "always" }, undefined, false, () => ({}), true);
      signInSettings.mode = "off";
      yield* probe("a", fixtureSite.link("open"));
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { fetchData: { identity: "anonymous" } } },
      });
      yield* probe("b", fixtureSite.link("gated"));
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "fixture", why: "sign_in" } } },
      });
      expect(signedPaths(site)).toEqual([]);
    }),
);

// An anonymous fetch on a site whose sign-in is Off meets a sign-in wall:
// its item is probed again as the sign-in, which waits for one.
it.effect("an anonymous fetch refused on a site whose sign-in is Off waits for a sign-in", () =>
  Effect.gen(function* () {
    const { probe, fetch, call, finish, signInSettings } = yield* setup;
    yield* probe("a", "https://example.org/a");
    const a = yield* call;
    const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
      .fetchData;
    signInSettings.mode = "off";
    yield* TestClock.adjust("1 minute");
    yield* fetch("a", "example.org", data);
    // Its data was made anonymous, so its item is probed again as the
    // sign-in, which waits for one at its start.
    expect(
      yield* finish(yield* call, { error: failing({ _tag: "downloader", why: "refused" }) }),
    ).toMatchObject({ e: { _tag: "reprobe" } });
    expect(yield* probe("a", "https://example.org/a")).toMatchObject({
      _tag: "hold",
      hold: { code: "sign_in", params: { site: "example.org", why: "unknown" } },
    });
  }),
);

// A site with no sign-in has none to switch to: whatever its downloader says
// of an identity, as a 403 from a VPN's exit, the attempt fails as a page no
// downloader could read, never a wait for a sign-in no one can give.
it.effect("a pixiv attempt refused as an identity fails, and never waits for a sign-in", () =>
  Effect.gen(function* () {
    const gdl = yield* Queue.unbounded<Call>();
    const { probe, end } = yield* setupWith(undefined, [{ ...fake(gdl), id: "gallery-dl" }]);
    yield* probe("a", "https://www.pixiv.net/en/artworks/12345");
    yield* Deferred.fail(
      (yield* Queue.take(gdl)).end,
      failing({ _tag: "downloader", why: "refused" }),
    );
    // The failure says what was tried before it, as the wait for a sign-in does.
    expect(yield* end).toMatchObject({
      e: {
        _tag: "failed",
        failure: {
          code: "not_read",
          params: {
            site: "pixiv",
            tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "refused" }],
          },
        },
      },
    });
    expect(yield* Queue.size(gdl)).toBe(0);
  }),
);

// A refusal the site gave a reason for keeps it on a site whose
// sign-in is Off, as the why of the wait for a sign-in; yt-dlp names an age
// gate and a members-only video.
it.effect(
  "an anonymous probe refused for a reason the contract names waits for a sign-in with it as its why on a site whose sign-in is Off",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, signInSettings } = yield* setup;
      signInSettings.mode = "off";
      yield* probe("a", "https://example.org/a");
      const ageGate = { ...failing({ _tag: "wall", reason: "age" }), code: "age_restricted" };
      expect(yield* finish(yield* call, { error: ageGate })).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in", params: { site: "example.org", why: "age" } } },
      });
    }),
);

// A refusal the site gave a reason for, met by both identities,
// waits for another sign-in with that reason, never as an account that can't see it.
it.effect(
  "an item both identities are refused for a reason the contract names waits for another sign-in with it",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, push } = yield* setup;
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      const members = { ...failing({ _tag: "wall", reason: "members" }), code: "members_only" };
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: members })).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: members })).toMatchObject({
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "example.org", why: "account_members" } },
        },
      });
    }),
);

// A step whose item an account already tried, met by an anonymous
// attempt once the site's sign-in is Off, still says an account tried: it
// waits for another.
it.effect(
  "a reason the contract names, met anonymous after the item switched and the site's sign-in went Off, says an account tried, waiting for another",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, push, signInSettings } = yield* setup;
      // Started signed in, then switched to anonymous.
      signInSettings.use = "always";
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      const ageGate = { ...failing({ _tag: "wall", reason: "age" }), code: "age_restricted" };
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: ageGate })).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      signInSettings.mode = "off";
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: ageGate })).toMatchObject({
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "example.org", why: "account_age" } },
        },
      });
    }),
);

// A fetch whose item was probed signed in, its site's sign-in turned Off
// since, has no sign-in to go out as: it waits for one, starting nothing.
it.effect("a fetch probed signed in waits for a sign-in once its site's sign-in is Off", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([gated("gated")]);
    const { sites, set, probe, end, push, step, onEnd, dir, signInSettings } = yield* setupWith(
      undefined,
      [fixture],
    );
    set.route = viaProxy(site);
    yield* push("fixture", [site.signIn("alice")]);
    yield* probe("a", fixtureSite.link("gated"));
    const probed = (yield* end).e as { _tag: "done"; value: Probed };
    expect(probed.value.fetchData.identity).toBe("signed_in");
    signInSettings.mode = "off";
    const f = probed.value.offer.formats[0]!;
    // No attempt starts: the fetch answers with the hold at once.
    const held = yield* sites.fetch(
      step("a", "fetch"),
      "fixture",
      probed.value.fetchData,
      [{ format: f.id, parts: f.carries }],
      dir,
      onEnd("a"),
    );
    expect(held).toMatchObject({
      _tag: "hold",
      hold: { code: "sign_in", params: { site: "fixture", why: "sign_in" } },
    });
    expect(signedPaths(site)).toEqual(["/item/gated alice"]);
  }),
);

it.effect(
  "a step waiting for a sign-in only the browser could bring asks it again five minutes on, and goes on once the browser has one",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([gated("gated")]);
      const { set, probe, end, signInSettings, browser } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      signInSettings.mode = "browser";
      signInSettings.browser = { name: "firefox" };
      yield* probe("a", fixtureSite.link("gated"));
      const held = (yield* end).e;
      expect(held).toMatchObject({ _tag: "hold", hold: { code: "sign_in" } });
      const since = held._tag === "hold" ? held.hold.since : 0;
      expect(held._tag === "hold" && held.hold.until).toBe(since + 5 * 60 * S);
      // Signed in in the browser, which tells no one: the step learns it
      // when it asks again.
      browser.cookies = [site.signIn("alice")];
      yield* TestClock.adjust("5 minutes");
      expect(yield* probe("a", fixtureSite.link("gated"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { fetchData: { identity: "signed_in" } } },
      });
      expect(signedPaths(site)).toEqual(["/item/gated alice"]);
    }),
);

it.effect(
  "a probe a sign-in wall switched says its item needed a sign-in, and its fetch goes out as it did; another item, even in the same task, starts anonymous",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([gated("gated"), fixtureSite.item("open")]);
      const { sites, set, probe, end, push, step, onEnd, dir } = yield* setupWith(undefined, [
        fixture,
      ]);
      set.route = viaProxy(site);
      yield* push("fixture", [site.signIn("alice")]);
      // The wall switches the probe to the sign-in, in the same step.
      yield* probe("a", fixtureSite.link("gated"));
      const probed = (yield* end).e as { _tag: "done"; value: Probed };
      expect(probed.value.offer.signInNeeded).toBe(true);
      // The fetch, a later step of another kind, goes out signed in at once.
      const f = probed.value.offer.formats[0]!;
      yield* sites.fetch(
        step("a", "fetch"),
        "fixture",
        probed.value.fetchData,
        [{ format: f.id, parts: f.carries }],
        dir,
        onEnd("a"),
      );
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
      // Another item, even in the same task (as an entry probe is), starts anonymous.
      yield* probe("a", fixtureSite.link("open"));
      const open = yield* end;
      expect(open).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect((open.e as { value: Probed }).value.offer.signInNeeded).toBeUndefined();
      expect(signedPaths(site)).toEqual(["/item/gated alice", "/item/gated/file alice"]);
    }),
);

it.effect(
  "an attempt starts signed in where the user chose it, with a run's own copy of the site's cookies and their user agent, on one connection, and its offer never says the item needed the sign-in",
  () =>
    Effect.gen(function* () {
      const { set, probe, call, finish, push, signInSettings } = yield* setup;
      signInSettings.use = "always";
      set.connections = 4;
      yield* push(
        "example.org",
        [
          { name: "sid", value: "s3cret", domain: ".example.org", path: "/" },
          { name: "other", value: "x", domain: ".other.net", path: "/" },
        ],
        "Mozilla/5.0 (pushed)",
      );
      yield* probe("a", "https://example.org/a");
      const c = yield* call;
      const file = c.run.cookies?.file;
      expect(file).toBeDefined();
      expect(c.run.cookies?.userAgent).toBe("Mozilla/5.0 (pushed)");
      expect(c.run.connections).toBe(1);
      // Only the site's own hosts' cookies, readable only by the user.
      const text = fs.readFileSync(file!, "utf8");
      expect(text).toContain("\tsid\ts3cret");
      expect(text).not.toContain("other.net");
      if (process.platform !== "win32") expect(fs.statSync(file!).mode & 0o077).toBe(0);
      const ended = yield* finish(c, { ok: probed("https://example.org/a") });
      expect((ended.e as { value: Probed }).value.offer.signInNeeded).toBeUndefined();
      // Deleted with the run.
      expect(fs.existsSync(file!)).toBe(false);
    }),
);

it.effect("a sign-in the site signed out expires, and its steps wait until a new one comes", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([gated("gated")]);
    const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
      fixture,
    ]);
    set.route = viaProxy(site);
    signInSettings.use = "always";
    const old = site.signIn("alice");
    yield* push("fixture", [old]);
    site.signOut(old);
    yield* probe("a", fixtureSite.link("gated"));
    // "Still signed in?" says no: no switch to anonymous, a wait for a sign-in.
    expect(yield* end).toMatchObject({
      task: "a",
      e: { _tag: "hold", hold: { code: "sign_in", params: { site: "fixture" } } },
    });
    expect(yield* signIns.record("fixture")).toMatchObject({ state: "expired", source: "explore" });
    expect(yield* probe("a", fixtureSite.link("gated"))).toMatchObject({
      _tag: "hold",
      hold: { code: "sign_in" },
    });
    // Signing in again releases it.
    yield* push("fixture", [site.signIn("alice")]);
    expect(yield* signIns.record("fixture")).toMatchObject({ state: "signed_in" });
    expect(yield* probe("a", fixtureSite.link("gated"))).toEqual({ _tag: "started" });
    expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
  }),
);

it.effect("a sign-in the site signed out gives way at once to another source's working one", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([gated("gated")]);
    const { set, probe, end, push, signIns, signInSettings } = yield* setupWith(undefined, [
      fixture,
    ]);
    set.route = viaProxy(site);
    signInSettings.use = "always";
    const old = site.signIn("alice");
    yield* push("fixture", [old]);
    const file = path.join(tempFolder("sites"), "cookies.txt");
    fs.writeFileSync(file, cookiesTxt([site.signIn("bob")]));
    signInSettings.cookiesFile = file;
    site.signOut(old);
    // Explore's comes first and is signed out; the cookies.txt file's takes
    // over in the same step, with no wait.
    yield* probe("a", fixtureSite.link("gated"));
    expect(yield* end).toMatchObject({
      task: "a",
      e: { _tag: "done", value: { fetchData: { identity: "signed_in" } } },
    });
    expect(signedPaths(site)).toEqual(["/item/gated bob"]);
    expect(yield* signIns.record("fixture")).toMatchObject({ source: "file" });
  }),
);

it.effect(
  "an account the site says is signed in but can't see the item waits once for another sign-in, no_access, which the same account's rotated cookies never pass",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([gated("members", ["bob"])]);
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      const alice = site.signIn("alice");
      yield* h.push("fixture", [alice]);
      // Anonymous, then switched to the account in the same step.
      yield* h.probe("a", fixtureSite.link("members"));
      expect(yield* h.end).toMatchObject({
        task: "a",
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "fixture", why: "no_access" } },
        },
      });
      expect(yield* h.signIns.record("fixture")).toMatchObject({ state: "signed_in" });
      // Offered again with the same sign-in, it holds again, starting no attempt.
      yield* TestClock.adjust("1 minute");
      const before = signedPaths(site).length;
      expect(yield* h.probe("a", fixtureSite.link("members"))).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "fixture", why: "no_access" } },
      });
      expect(signedPaths(site)).toHaveLength(before);
      // The same account with its other cookies rotated is no other account.
      yield* h.push("fixture", [
        alice,
        { name: "rotating", value: "2", domain: ".fixture.test", path: "/" },
      ]);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", fixtureSite.link("members"))).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "fixture", why: "no_access" } },
      });
      expect(signedPaths(site)).toHaveLength(before);
      // Another sign-in, which the site lets see it, lets it go out.
      yield* h.push("fixture", [site.signIn("bob")]);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("a", fixtureSite.link("members"));
      expect(yield* h.end).toMatchObject({ task: "a", e: { _tag: "done" } });
    }),
);

// Anonymously a private playlist reads like one that never existed, so
// on a site whose sign-in rule says a private item can look missing (YouTube)
// the task's own probe that ends gone is tried once signed in.
const youtubeSid = { name: "SID", value: "v", domain: ".youtube.com", path: "/" };

it.effect(
  "a gone own probe on a site whose private items look missing is tried once signed in: its offer comes back, and gone again ends the task gone after two attempts",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, push } = yield* setup;
      yield* push("youtube", [youtubeSid]);
      const gone = { error: { _tag: "gone" } } as const;
      // Visible to the account: anonymous first, then signed in, once the
      // site's spacing passes.
      yield* probe("a", watchLink("a"));
      const anonymous = yield* call;
      expect(anonymous.run.cookies).toBeUndefined();
      expect(yield* finish(anonymous, gone)).toMatchObject({ e: { _tag: "hold" } });
      yield* TestClock.adjust("1 minute");
      yield* probe("a", watchLink("a"));
      const signed = yield* call;
      expect(signed.run.cookies).toBeDefined();
      expect(yield* finish(signed, { ok: probed(watchLink("a")) })).toMatchObject({
        task: "a",
        e: { _tag: "done" },
      });
      // Gone for the account too.
      yield* TestClock.adjust("1 minute");
      yield* probe("b", watchLink("b"));
      const anonymousB = yield* call;
      expect(anonymousB.run.cookies).toBeUndefined();
      expect(yield* finish(anonymousB, gone)).toMatchObject({ e: { _tag: "hold" } });
      yield* TestClock.adjust("1 minute");
      yield* probe("b", watchLink("b"));
      const again = yield* call;
      expect(again.run.cookies).toBeDefined();
      expect(yield* finish(again, gone)).toMatchObject({ task: "b", e: { _tag: "gone" } });
    }),
);

it.effect(
  "a gone own probe is final after one anonymous attempt where the site has no sign-in, its sign-in is Off, its rule doesn't say private items look missing, the step is an entry probe, the task was added by a list, or the probe started signed in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const gone = { error: { _tag: "gone" } } as const;
      // No sign-in at YouTube.
      yield* h.probe("none", watchLink("n"));
      expect(yield* h.finish(yield* h.call, gone)).toMatchObject({ e: { _tag: "gone" } });
      // A sign-in that is Off.
      yield* h.push("youtube", [youtubeSid]);
      h.signInSettings.mode = "off";
      yield* TestClock.adjust("1 minute");
      yield* h.probe("off", watchLink("o"));
      expect(yield* h.finish(yield* h.call, gone)).toMatchObject({ e: { _tag: "gone" } });
      h.signInSettings.mode = "auto";
      // An entry probe, which a walk runs for each entry: a walk's private
      // entries never each spend the account.
      yield* TestClock.adjust("1 minute");
      yield* h.sites.probe(
        { task: "walk", epoch: 1, kind: "probe", on: "entry" },
        { link: watchLink("e") },
        h.onEnd("walk"),
        0,
        undefined,
      );
      expect(yield* h.finish(yield* h.call, gone)).toMatchObject({ e: { _tag: "gone" } });
      // A task a list's walk added: its private entries never each spend
      // the account.
      yield* TestClock.adjust("1 minute");
      yield* h.sites.probe(
        { task: "listed", epoch: 1, kind: "probe" },
        { link: watchLink("l"), fromList: true },
        h.onEnd("listed"),
        0,
        undefined,
      );
      expect(yield* h.finish(yield* h.call, gone)).toMatchObject({ e: { _tag: "gone" } });
      // A probe that started signed in, as the user's Start signed in
      // says: its one attempt is the signed-in one.
      h.signInSettings.use = "always";
      yield* TestClock.adjust("1 minute");
      yield* h.probe("signed", watchLink("s"));
      expect(yield* h.finish(yield* h.call, gone)).toMatchObject({ e: { _tag: "gone" } });
      h.signInSettings.use = "needed";
      // A site whose rule doesn't say it, though it has a working sign-in.
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("plain", "https://example.org/p");
      expect(yield* h.finish(yield* h.call, gone)).toMatchObject({ e: { _tag: "gone" } });
    }),
);

// Only the task's own probe goes signed in for a page no downloader read:
// an entry's probe, and a task a list added, end as a page not read, so a
// downloader that breaks never sends a whole channel to the account.  A
// refusal or the site's wall still asks for the sign-in, as before.
it.effect(
  "an entry's probe, and a task a list added, that no downloader read end not_read without going signed in; refused, or at a wall, they go signed in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.push("youtube", [youtubeSid]);
      const entry = (task: string, link: string) =>
        h.sites.probe(
          { task, epoch: 1, kind: "probe", on: "entry" },
          { link },
          h.onEnd(task),
          0,
          undefined,
        );
      const listed = (task: string, link: string) =>
        h.sites.probe(
          { task, epoch: 1, kind: "probe" },
          { link, fromList: true },
          h.onEnd(task),
          0,
          undefined,
        );
      yield* entry("e", watchLink("e"));
      expect(
        yield* h.finish(yield* h.call, {
          error: failing({ _tag: "downloader", why: "unreadable" }),
        }),
      ).toMatchObject({ task: "e", e: { _tag: "failed", failure: { code: "not_read" } } });
      yield* TestClock.adjust("1 minute");
      yield* listed("l", watchLink("l"));
      expect(
        yield* h.finish(yield* h.call, { error: failing({ _tag: "downloader", why: "nothing" }) }),
      ).toMatchObject({ task: "l", e: { _tag: "failed", failure: { code: "not_read" } } });
      for (const [task, error] of [
        ["r", failing({ _tag: "downloader", why: "refused" })],
        ["w", failing({ _tag: "wall", reason: "age" })],
      ] as const) {
        yield* TestClock.adjust("1 minute");
        yield* entry(task, watchLink(task));
        const anonymous = yield* h.call;
        expect(anonymous.run.cookies).toBeUndefined();
        // Signed in after the site's spacing, as any attempt waits.
        expect(yield* h.finish(anonymous, { error })).toMatchObject({
          e: { _tag: "hold", hold: { code: "pacing" } },
        });
        yield* TestClock.adjust("1 minute");
        yield* entry(task, watchLink(task));
        const signed = yield* h.call;
        expect([task, signed.run.cookies]).toEqual([task, { file: expect.any(String) }]);
        yield* h.finish(signed, { ok: probed(watchLink(task)) });
      }
    }),
);

it.effect(
  "a gone own probe's signed-in retry waits as pacing when the account's hourly allowance is used up",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Gentle divides YouTube's 300 signed-in starts an hour by 30,
      // so ten starts spend the allowance, 5.5 minutes apart: past the
      // account's spacing, at most 10 s times 30.
      h.set.gentle = { _tag: "custom", factor: 30 };
      yield* h.push("youtube", [youtubeSid]);
      h.signInSettings.use = "always";
      for (let i = 0; i < 10; i++) {
        if (i > 0) yield* TestClock.adjust("5.5 minutes");
        expect(yield* h.probe(`t${i}`, watchLink(`t${i}`))).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.call, { ok: probed(watchLink(`t${i}`)) });
      }
      yield* TestClock.adjust("5.5 minutes");
      expect(yield* h.probe("t10", watchLink("t10"))).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing" },
      });
      h.signInSettings.use = "needed";
      yield* h.probe("g", watchLink("g"));
      expect(yield* h.finish(yield* h.call, { error: { _tag: "gone" } })).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      // Past the site's own spacing, at most 3 s times 30, the account's
      // hour still holds the retry: not failed, not let through.
      yield* TestClock.adjust("2 minutes");
      expect(yield* h.probe("g", watchLink("g"))).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing", until: 60 * 60 * S, startNow: false, tryNow: false },
      });
    }),
);

it.effect(
  "a site with no sign-in check waits for another sign-in after a refused one, as sign_in_failed",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, push } = yield* setup;
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      yield* probe("a", "https://example.org/a");
      // Switched to the sign-in at once, the step waits only for what its
      // next attempt meets: the site's spacing.
      expect(
        yield* finish(yield* call, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      yield* probe("a", "https://example.org/a");
      const signed = yield* call;
      expect(signed.run.cookies).toBeDefined();
      expect(
        yield* finish(signed, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "example.org", why: "refused" } },
        },
      });
      // Offered again with the same sign-in, it holds again, starting no attempt.
      yield* TestClock.adjust("1 minute");
      expect(yield* probe("a", "https://example.org/a")).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "example.org", why: "refused" } },
      });
      // Another sign-in lets it go out.
      yield* push("example.org", [
        { name: "sid", value: "other", domain: ".example.org", path: "/" },
      ]);
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "https://example.org/a");
      expect((yield* call).run.cookies).toBeDefined();
    }),
);

it.effect(
  "a site refusing the client waits for a sign-in with a user agent where its sign-in has none, at once from an anonymous attempt; one with its user agent takes the ladder",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, push, signInSettings } = yield* setup;
      const sid = { name: "sid", value: "v", domain: ".example.org", path: "/" };
      const challenge = failing({ _tag: "downloader", why: "bot_check" });
      // A cookies.txt-like sign-in: its source knows no user agent, so the
      // challenge it would meet too is never sent to.
      yield* push("example.org", [sid]);
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: challenge })).toMatchObject({
        e: {
          _tag: "hold",
          hold: { code: "sign_in", params: { site: "example.org", why: "user_agent" } },
        },
      });
      // Started signed in, as the user chose.
      signInSettings.use = "always";
      yield* TestClock.adjust("1 minute");
      yield* probe("c", "https://example.org/c");
      const signed = yield* call;
      expect(signed.run.cookies).toBeDefined();
      expect(yield* finish(signed, { error: challenge })).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in", params: { why: "user_agent" } } },
      });
      signInSettings.use = "needed";
      // Pushed with the browser's user agent, a refusal is the account's.
      yield* push("example.org", [sid], "Firefox/150");
      yield* TestClock.adjust("1 minute");
      yield* probe("b", "https://example.org/b");
      yield* finish(yield* call, { error: challenge });
      yield* TestClock.adjust("1 minute");
      yield* probe("b", "https://example.org/b");
      expect(yield* finish(yield* call, { error: challenge })).toMatchObject({
        e: { _tag: "hold", hold: { code: "sign_in", params: { why: "refused" } } },
      });
    }),
);

it.effect(
  "a step that started signed in and meets an identity error goes on anonymous at once, never waiting for a sign-in",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, push, signInSettings } = yield* setup;
      signInSettings.use = "always";
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      yield* probe("a", "https://example.org/a");
      const signed = yield* call;
      expect(signed.run.cookies).toBeDefined();
      // Only the site's spacing holds its next attempt, which is anonymous.
      expect(
        yield* finish(signed, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: { _tag: "hold", hold: { code: "pacing" } },
      });
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "https://example.org/a");
      const anonymous = yield* call;
      expect(anonymous.run.cookies).toBeUndefined();
      yield* finish(anonymous, { ok: probed("https://example.org/a") });
    }),
);

// Bug: the look at a switched attempt's sign-in, which may read the
// browser, ran inside the mask, so a pause waited on the key-store prompt.
it.effect("a step stopped while its switch of identity reads the browser stops at once", () =>
  Effect.gen(function* () {
    const { sites, probe, call, finish, signInSettings, browser, step } = yield* setup;
    signInSettings.mode = "browser";
    signInSettings.browser = { name: "firefox" };
    browser.cookies = [{ name: "sid", value: "v", domain: ".example.org", path: "/" }];
    yield* probe("a", "https://example.org/a");
    const anonymous = yield* call;
    // Long enough that the switch reads the browser again, which waits.
    yield* TestClock.adjust("2 minutes");
    const gate = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
    browser.gate = gate;
    const ending = yield* Effect.forkChild(
      finish(anonymous, { error: failing({ _tag: "downloader", why: "refused" }) }),
      { startImmediately: true },
    );
    yield* Deferred.await(gate.entered);
    // The stop, given a second on the test clock while the read still waits.
    const stopping = yield* Effect.forkChild(
      Effect.exit(sites.stop(step("a", "probe"))).pipe(Effect.timeoutOption("1 second")),
      { startImmediately: true },
    );
    yield* TestClock.adjust("1 second");
    const stopped = yield* Fiber.join(stopping);
    yield* Deferred.succeed(gate.go, undefined);
    yield* Fiber.interrupt(ending);
    expect(Option.isSome(stopped) && Exit.isSuccess(stopped.value)).toBe(true);
    expect(sites.running(step("a", "probe"))).toBe(false);
  }),
);

it.effect(
  "a walk that switches identity lists on from its last batch, never listing again what it listed",
  () =>
    Effect.gen(function* () {
      const { probe, call, push } = yield* setup;
      yield* push("fixture", [
        { name: "fixture_session", value: "v", domain: ".fixture.test", path: "/" },
      ]);
      const list = "http://fixture.test/list/l";
      const w = walkOf([]);
      yield* probe("a", list, { walk: w.walk });
      const first = yield* call;
      const report = first.report as ProbeReport;
      yield* report.list({ link: list, kind: "playlist", newestFirst: false });
      yield* report.entries([{ link: "http://fixture.test/item/x", isList: false, position: 1 }], {
        page: 2,
      });
      // The site wants the account from here: the step goes on signed in,
      // from where the anonymous attempt got to.
      yield* Deferred.fail(first.end, failing({ _tag: "downloader", why: "refused" }));
      const signed = yield* call;
      expect(signed.run.cookies).toBeDefined();
      expect(signed.walk?.cursor).toEqual({ page: 2 });
    }),
);

it.effect(
  "a step stopped while it switches identity reports no end, and goes on as the other identity when offered again",
  () =>
    Effect.gen(function* () {
      const { sites, probe, call, end, push, signInSettings, pauseNext, step } = yield* setup;
      signInSettings.use = "always";
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      yield* probe("a", "https://example.org/a");
      const signed = yield* call;
      // The switched attempt waits at the gate until the test lets it go on.
      const gate = yield* pauseNext;
      yield* Deferred.fail(signed.end, failing({ _tag: "downloader", why: "refused" }));
      yield* Deferred.await(gate.entered);
      const stopping = yield* Effect.forkChild(sites.stop(step("a", "probe")), {
        startImmediately: true,
      });
      yield* Deferred.succeed(gate.go, undefined);
      yield* Fiber.join(stopping);
      expect(sites.running(step("a", "probe"))).toBe(false);
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      const again = yield* call;
      expect(again.run.cookies).toBeUndefined();
      // The next end is the new attempt's own: the stopped one reported none.
      yield* Deferred.succeed(again.end, probed("https://example.org/a"));
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
    }),
);

it.effect(
  "a probe that switched identity still leads for its item, so another probe of it as that identity waits for its end and is answered from its offer",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([{ ...gated("lead"), probeStalls: true }]);
      const { set, probe, end, push, signInSettings } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      yield* push("fixture", [site.signIn("alice")]);
      // Anonymous, then at once signed in, which stalls at the site.
      expect(yield* probe("a", fixtureSite.link("lead"))).toEqual({ _tag: "started" });
      yield* Effect.promise(() => site.held("lead"));
      signInSettings.use = "always";
      expect(yield* probe("b", fixtureSite.link("lead"))).toMatchObject({
        _tag: "hold",
        hold: { code: "looking_up" },
      });
      site.release("lead");
      const led = yield* end;
      expect(led).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(yield* probe("b", fixtureSite.link("lead"))).toEqual({ _tag: "ended" });
      expect(yield* end).toEqual({ task: "b", e: led.e });
      expect(signedPaths(site)).toEqual(["/item/lead alice"]);
    }),
);

it.effect(
  "a probe held on one that goes out as another identity runs itself once it ends, never answered from what that identity was shown",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([{ ...fixtureSite.item("lead"), probeStalls: true }]);
      const { set, probe, end, push, signInSettings } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      yield* push("fixture", [site.signIn("alice")]);
      signInSettings.use = "always";
      expect(yield* probe("a", fixtureSite.link("lead"))).toEqual({ _tag: "started" });
      yield* Effect.promise(() => site.held("lead"));
      signInSettings.use = "needed";
      expect(yield* probe("b", fixtureSite.link("lead"))).toMatchObject({
        _tag: "hold",
        hold: { code: "looking_up" },
      });
      site.release("lead");
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(yield* probe("b", fixtureSite.link("lead"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "done", value: { fetchData: { identity: "anonymous" } } },
      });
      expect(signedPaths(site)).toEqual(["/item/lead alice"]);
      expect(asked(site, "lead")).toBe(2);
    }),
);

it.effect(
  "a fetch goes out as its data was probed, whatever the start choice says since, and an identity error there probes again as the other identity",
  () =>
    Effect.gen(function* () {
      const { sites, probe, fetch, call, finish, push, signInSettings } = yield* setup;
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      yield* probe("a", "https://example.org/a");
      const { e } = yield* finish(yield* call, { ok: probed("https://example.org/a") });
      const data = (e as { _tag: "done"; value: Probed }).value.fetchData;
      // What its result records it was made by.
      expect(sites.madeBy(data)).toEqual({ engine: "fake", identity: "anonymous" });
      signInSettings.use = "always";
      yield* TestClock.adjust("1 minute");
      yield* fetch("a", "example.org", data);
      const fetching = yield* call;
      expect(fetching.run.cookies).toBeUndefined();
      expect(
        yield* finish(fetching, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: { _tag: "reprobe" },
      });
      // Probed again as the other identity, which the start choice no longer decides.
      signInSettings.use = "needed";
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "https://example.org/a");
      const again = yield* call;
      expect(again.run.cookies).toBeDefined();
      yield* finish(again, { ok: probed("https://example.org/a") });
    }),
);

// The account a fetch was refused is kept with the switch away from it, in
// the item's row, so the wait the anonymous probe ends on never asks it
// again, across a restart too.
it.effect(
  "an account a fetch was refused is never asked again by the wait its item's anonymous probe ends on, across a restart too, while another account goes out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "https://example.org/a";
      const refused = { error: failing({ _tag: "downloader", why: "refused" }) } as const;
      const wait = {
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "example.org", why: "refused" } },
      };
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* h.probe("a", link);
      const { e } = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (e as { _tag: "done"; value: Probed }).value.fetchData;
      expect(data.identity).toBe("signed_in");
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("a", "example.org", data);
      expect(yield* h.finish(yield* h.call, refused)).toMatchObject({ e: { _tag: "reprobe" } });
      yield* TestClock.adjust("1 minute");
      yield* h.probe("a", link);
      const anonymous = yield* h.call;
      expect(anonymous.run.cookies).toBeUndefined();
      expect(yield* h.finish(anonymous, refused)).toMatchObject({ e: wait });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", link)).toMatchObject(wait);
      yield* h.restart;
      expect(yield* h.probe("a", link)).toMatchObject(wait);
      yield* h.push("example.org", [
        { name: "sid", value: "w", domain: ".example.org", path: "/" },
      ]);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", link)).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
    }),
);

it.effect(
  "an identity error at a fetch from a listed row's offer probes that item again as the other identity",
  () =>
    Effect.gen(function* () {
      const { probe, fetch, call, finish, push } = yield* setup;
      yield* push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
      const list = "https://example.org/feed.xml";
      const row = "https://example.org/a";
      const w = walkOf([]);
      yield* probe("l", list, { walk: w.walk });
      const listing = yield* call;
      const report = listing.report as ProbeReport;
      yield* report.list({ link: list, kind: "feed", newestFirst: true });
      yield* report.entries(
        [{ link: row, isList: false, position: 1, probed: { offer: offerOf(row), data: {} } }],
        {},
      );
      yield* finish(listing, { ok: probed(list) });
      const data = w.batches[0]!.rows[0]!.probed!.fetchData;
      // The entry's own task fetches from the row's offer.
      yield* TestClock.adjust("1 minute");
      yield* fetch("e", "example.org", data);
      expect(
        yield* finish(yield* call, { error: failing({ _tag: "downloader", why: "refused" }) }),
      ).toMatchObject({
        e: { _tag: "reprobe" },
      });
      yield* TestClock.adjust("1 minute");
      yield* probe("e", row);
      expect((yield* call).run.cookies).toBeDefined();
    }),
);

it.effect(
  "signed in, the account's spacing and hourly budget hold its requests, past Start now, Try now and a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.set.gentle = "off";
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const once = (task: string) =>
        Effect.gen(function* () {
          expect(yield* h.probe(task, `https://example.org/${task}`)).toEqual({ _tag: "started" });
          yield* h.finish(yield* h.call, { ok: probed(`https://example.org/${task}`) });
        });
      yield* once("t0");
      // The site's own spacing is 1 s; the account's, 3 s (no rule: the
      // default), which Start now doesn't pass, nor a restart.
      yield* h.restart;
      yield* TestClock.adjust("1 second");
      expect(yield* h.probe("t1", "https://example.org/t1", { extra: 1 })).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing", until: 3 * S, startNow: false, tryNow: false },
      });
      // Nor does a Try now made a second after the hold began.
      yield* TestClock.adjust("1 second");
      expect(
        yield* h.probe("t1", "https://example.org/t1", { tryAt: yield* h.stamp }),
      ).toMatchObject({ _tag: "hold", hold: { code: "pacing", until: 3 * S } });
      // An anonymous request at the site isn't the account's.
      h.signInSettings.use = "needed";
      expect(yield* h.probe("anon", "https://example.org/anon")).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { ok: probed("https://example.org/anon") });
      h.signInSettings.use = "always";
      // 120 signed-in starts an hour, the default.
      for (let i = 1; i < 120; i++) {
        yield* TestClock.adjust("3 seconds");
        yield* once(`t${i}`);
      }
      yield* TestClock.adjust("3 seconds");
      yield* h.restart;
      expect(yield* h.probe("over", "https://example.org/over", { extra: 1 })).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing", until: 60 * 60 * S, startNow: false, tryNow: false },
      });
      yield* TestClock.adjust("1 second");
      expect(
        yield* h.probe("over", "https://example.org/over", { tryAt: yield* h.stamp }),
      ).toMatchObject({ _tag: "hold", hold: { code: "pacing", until: 60 * 60 * S } });
      yield* TestClock.adjust("1 hour");
      expect(yield* h.probe("over", "https://example.org/over")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "signed in, Gentle scales the account's spacing, the downloader's own requests' included, and divides its hourly budget",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.set.gentle = "careful";
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      expect(yield* h.probe("t0", "https://example.org/t0")).toEqual({ _tag: "started" });
      const c = yield* h.call;
      // The account's 3 s (no rule: the default), eight times over.
      expect(yield* c.run.spacing.get).toBe(24_000);
      yield* h.finish(c, { ok: probed("https://example.org/t0") });
      yield* TestClock.adjust("23 seconds");
      expect(yield* h.probe("t1", "https://example.org/t1")).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing", until: 24 * S },
      });
      yield* TestClock.adjust("1 second");
      expect(yield* h.probe("t1", "https://example.org/t1")).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { ok: probed("https://example.org/t1") });
      // The default 120 starts an hour, eight times fewer: 15.
      for (let i = 2; i < 15; i++) {
        yield* TestClock.adjust("24 seconds");
        expect(yield* h.probe(`t${i}`, `https://example.org/t${i}`)).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.call, { ok: probed(`https://example.org/t${i}`) });
      }
      yield* TestClock.adjust("24 seconds");
      expect(yield* h.probe("over", "https://example.org/over")).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing", until: 60 * 60 * S },
      });
    }),
);

// A site the manifest refuses is refused before any
// downloader sees its link, whichever would take it, with nothing asked of
// the site; a pattern with a path refuses only that path.
it.effect(
  "a link the manifest refuses ends refused before any downloader, whichever would take it, a pattern with a path only on its path",
  () =>
    Effect.gen(function* () {
      const { probe, call, end, refusing } = yield* setup;
      refusing.patterns = ["example\\.org/drm/", "unclaimed\\.test"];
      // Taken by the test's downloader, and by none; and read without its
      // trackers, as a search result's redirect.
      for (const [link, site] of [
        ["https://www.example.org/drm/film", "example.org"],
        ["https://unclaimed.test/film", "unclaimed.test"],
        ["https://www.google.com/url?q=https%3A%2F%2Fexample.org%2Fdrm%2Ffilm&sa=D", "example.org"],
      ] as const) {
        expect(yield* probe("a", link)).toEqual({ _tag: "ended" });
        expect(yield* end).toEqual({
          task: "a",
          e: { _tag: "failed", failure: { code: "site_refused", params: { site } } },
        });
      }
      // Outside the path, the site is asked as ever: the first call that
      // reaches the downloader is this one.
      expect(yield* probe("b", "https://example.org/free/film")).toEqual({ _tag: "started" });
      expect((yield* call).link).toBe("https://example.org/free/film");
      // gallery-dl takes a direct image link on any host.
      const g = yield* setupWith(undefined, [gallerydl]);
      g.refusing.patterns = ["images\\.example\\.org"];
      expect(yield* g.probe("c", "https://images.example.org/a.jpg")).toEqual({ _tag: "ended" });
      expect(yield* g.end).toEqual({
        task: "c",
        e: {
          _tag: "failed",
          failure: { code: "site_refused", params: { site: "images.example.org" } },
        },
      });
    }),
);

it.effect("a probe whose offer is at a refused site ends refused", () =>
  Effect.gen(function* () {
    const { probe, call, finish, refusing } = yield* setup;
    refusing.patterns = ["example\\.org/drm/"];
    // A page whose video is at a refused path, as an embed is.
    yield* probe("a", "https://example.org/page");
    const c = yield* call;
    expect(yield* finish(c, { ok: probed("https://example.org/drm/film") })).toEqual({
      task: "a",
      e: { _tag: "failed", failure: { code: "site_refused", params: { site: "example.org" } } },
    });
  }),
);

it.effect(
  "a fetch from data whose item a newer manifest refuses ends refused before its downloader",
  () =>
    Effect.gen(function* () {
      const { probe, fetch, call, end, finish, refusing } = yield* setup;
      yield* probe("a", "https://example.org/film");
      const done = (yield* finish(yield* call, { ok: probed("https://example.org/film") })) as {
        readonly e: { readonly value: { readonly fetchData: FetchData } };
      };
      refusing.patterns = ["example\\.org"];
      expect(yield* fetch("a", "example.org", done.e.value.fetchData)).toEqual({ _tag: "ended" });
      expect(yield* end).toEqual({
        task: "a",
        e: { _tag: "failed", failure: { code: "site_refused", params: { site: "example.org" } } },
      });
    }),
);

it.effect(
  "a newer manifest ends the running attempts at the sites it refuses, refused, and leaves the rest running",
  () =>
    Effect.gen(function* () {
      const { sites, probe, call, end, finish, refusing } = yield* setup;
      yield* probe("a", "https://example.org/film");
      yield* call;
      yield* probe("b", "https://www.youtube.com/watch?v=aaaaaaaaaaa");
      const b = yield* call;
      refusing.patterns = ["example\\.org"];
      yield* sites.refusalsChanged;
      expect(yield* end).toEqual({
        task: "a",
        e: { _tag: "failed", failure: { code: "site_refused", params: { site: "example.org" } } },
      });
      expect(
        yield* finish(b, { ok: probed("https://www.youtube.com/watch?v=aaaaaaaaaaa") }),
      ).toMatchObject({
        task: "b",
        e: { _tag: "done" },
      });
    }),
);

// A share link names nothing until its probe follows it: a hop that
// leads to a refused site ends the probe refused, before that hop's
// request and before any downloader.  Hand-written answer, modeled on
// Reddit's (above).
it.effect(
  "a share link whose redirect leads to a refused site ends refused before the downloader",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end, refusing } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      refusing.patterns = ["reddit\\.com/r/pics/comments/"];
      api.answers.push({
        status: 301,
        headers: { location: "https://www.reddit.com/r/pics/comments/abc123/a_title/" },
      });
      yield* probe("a", "http://www.reddit.com/u/jo/s/abc456GHIJ");
      expect(yield* end).toEqual({
        task: "a",
        e: { _tag: "failed", failure: { code: "site_refused", params: { site: "reddit" } } },
      });
      expect(api.asked).toEqual(["www.reddit.com/u/jo/s/abc456GHIJ"]);
      expect(yield* Queue.size(gdl)).toBe(0);
    }),
);

// A step held at a site, as by a backoff, waits on nothing a refusal lifts:
// a newer manifest that refuses the site wakes it, and offered again it
// ends refused before its hold.
it.effect(
  "a step held at a site a newer manifest refuses is woken, and offered again ends refused before its hold",
  () =>
    Effect.gen(function* () {
      const { sites, probe, call, end, finish, keys, refusing } = yield* setup;
      yield* probe("a", "https://example.org/film");
      const held = (yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })) as {
        readonly e: { readonly _tag: string; readonly hold?: Hold };
      };
      refusing.patterns = ["example\\.org"];
      yield* sites.refusalsChanged;
      expect(woke(keys, held.e)).toBe(true);
      expect(yield* probe("a", "https://example.org/film")).toEqual({ _tag: "ended" });
      expect(yield* end).toEqual({
        task: "a",
        e: { _tag: "failed", failure: { code: "site_refused", params: { site: "example.org" } } },
      });
    }),
);

// A refusal that lands while an attempt sets up, past the check before any
// hold, ends it refused before it counts toward its site's spacing or, signed
// in, the account's budget: it sent nothing.
it.effect(
  "an attempt a newer manifest refuses while it sets up ends refused, counted toward neither the site's spacing nor the account's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.set.gentle = "off";
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const p = yield* h.pauseNext;
      const a = yield* Effect.forkChild(h.probe("a", "https://example.org/drm/film"));
      yield* Deferred.await(p.entered);
      h.refusing.patterns = ["example\\.org/drm/"];
      yield* h.sites.refusalsChanged;
      yield* Deferred.succeed(p.go, undefined);
      expect(yield* Fiber.join(a)).toEqual({ _tag: "ended" });
      expect(yield* h.end).toMatchObject({
        task: "a",
        e: { _tag: "failed", failure: { code: "site_refused" } },
      });
      // The next request at the site starts at once, as the first would.
      expect(yield* h.probe("b", "https://example.org/free/film")).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
    }),
);

// What an add and a plan read of a link: one at a refused site is ignored,
// naming the site, read without its trackers as every link is.
it.effect(
  "an input's link at a refused site is ignored, naming its site, read without its trackers",
  () =>
    Effect.gen(function* () {
      const { sites, refusing } = yield* setup;
      refusing.patterns = ["example\\.org/drm/"];
      const ignored = { _tag: "ignored", code: "site_refused", params: { site: "example.org" } };
      expect(sites.asInput("https://example.org/drm/film")).toEqual(ignored);
      expect(
        sites.asInput("https://www.google.com/url?q=https%3A%2F%2Fexample.org%2Fdrm%2Ffilm&sa=D"),
      ).toEqual(ignored);
      expect(sites.asInput("https://example.org/free/film")).toEqual(
        rules.recognize("https://example.org/free/film"),
      );
    }),
);

// ---- Site proofs.

// A fake `bgutils` minter: each spawn is one process, which answers `start`
// as `state.mode` says (ready, its integrity token lasting `state.ttl`
// seconds; failed, exiting; or never) and each `mint` with
// `proof-<its number>:<binding>`.  `closed` completes once it is stopped.
// What Sites answers its fetch is in `said`.
const minterProcesses = () => {
  // `fetch`: a link it asks Sites to fetch before it gets ready.
  const state: { mode: "ready" | "fail" | "silent"; ttl: number; fetch?: string } = {
    mode: "ready",
    ttl: 3600,
  };
  const spawned: Array<{
    readonly command: Command;
    readonly scope: string;
    readonly said: Array<{ readonly [k: string]: any }>;
    readonly closed: Deferred.Deferred<void>;
  }> = [];
  const layer = Layer.succeed(Spawner, {
    spawn: (command) =>
      Effect.gen(function* () {
        const n = spawned.length + 1;
        const out = yield* Queue.unbounded<string, Cause.Done>();
        const exited = yield* Deferred.make<number>();
        const closed = yield* Deferred.make<void>();
        const said: Array<{ readonly [k: string]: any }> = [];
        spawned.push({ command, scope: yield* SpawnScope, said, closed });
        yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
        const say = (m: object) => Queue.offer(out, JSON.stringify(m));
        const heard = (line: string) =>
          Effect.gen(function* () {
            const m = JSON.parse(line) as { readonly [k: string]: any };
            said.push(m);
            if ("start" in m && state.fetch !== undefined)
              yield* say({ fetch: { id: 1, url: state.fetch, method: "GET", headers: {} } });
            else if ("start" in m && state.mode === "ready")
              yield* say({ ready: { ttl: state.ttl } });
            if ("response" in m) yield* say({ ready: { ttl: state.ttl } });
            if ("start" in m && state.mode === "fail") {
              yield* say({ failed: { reason: "no challenge on the page" } });
              yield* Deferred.succeed(exited, 1);
            }
            if ("mint" in m)
              yield* say({ proof: { id: m["mint"].id, proof: `proof-${n}:${m["mint"].binding}` } });
          });
        return {
          stdin: Sink.forEach(heard),
          stdout: Stream.fromQueue(out),
          stderr: Stream.empty,
          exit: Deferred.await(exited),
        };
      }),
  });
  return { state, spawned, layer };
};
const bgutilsRef: ToolRef = {
  tool: "bgutils",
  version: "4.0.3-1",
  dir: "/data/tools/bgutils/4.0.3-1",
  files: { minter: "/data/tools/bgutils/4.0.3-1/minter.mjs" },
};
const jsRuntimeRef: ToolRef = {
  tool: "js-runtime",
  version: "24.15.0",
  dir: "/Applications/Arroxy.app/Contents/MacOS",
  files: { node: "/Applications/Arroxy.app/Contents/MacOS/Arroxy" },
  env: { ELECTRON_RUN_AS_NODE: "1" },
};
// Sites whose downloader asks for site proofs, as yt-dlp does, with the
// fake minter; `bgutils`: what setting up that tool answers.
const proofSetup = (
  minters: ReturnType<typeof minterProcesses>,
  bgutils: Readied = { _tag: "ready", ref: bgutilsRef },
) =>
  setupWith(undefined, (calls) => [{ ...fake(calls), siteProofs: true }], undefined, {
    ensureTool: (tool) =>
      Effect.succeed<Readied>(
        tool === "bgutils"
          ? bgutils
          : tool === "js-runtime"
            ? { _tag: "ready", ref: jsRuntimeRef }
            : { _tag: "failed", failure: { code: "no_tool_for_platform", params: { tool } } },
      ),
    spawner: minters.layer,
  });
const ytVideo = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
// What setting up the minter's tool answers while it is being set up.
const bgutilsSettingUp: Hold = {
  code: "tool_setup",
  params: { tool: "bgutils" },
  since: 0,
  keys: ["tool:bgutils"],
  startNow: false,
  tryNow: false,
};

it.effect(
  "an anonymous YouTube attempt's site proofs come from one minter per route, which asks for its pages on the route",
  () =>
    Effect.gen(function* () {
      const m = minterProcesses();
      const { sites, set, probe, call, step } = yield* proofSetup(m);
      const api = yield* proxiedSite;
      set.route = api.route;
      m.state.fetch = "http://www.youtube.com/minter-page";
      api.answers.push({ status: 200 }, { status: 200 }, { status: 200 });
      yield* probe("a", ytVideo);
      const a = yield* call;
      yield* a.report.strategy("tv");
      expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.some("proof-1:visitor-1"));
      // One BotGuard run, on the app's JS runtime, from YouTube's home page.
      expect(m.spawned.map((p) => [p.scope, p.command.tool, p.command.args])).toEqual([
        [`sites:minter:youtube:${api.route.url}`, jsRuntimeRef, [bgutilsRef.files["minter"]]],
      ]);
      const start = m.spawned[0]?.said[0]?.["start"];
      expect(start?.home).toBe("https://www.youtube.com/");
      // Its page went out on the route, as the user agent jsdom reports.
      const page = api.asked.indexOf("www.youtube.com/minter-page");
      expect(page).toBeGreaterThanOrEqual(0);
      expect(api.agents[page]).toBe(start?.userAgent);
      expect(m.spawned[0]?.said[1]).toMatchObject({ response: { id: 1, status: 200 } });
      expect(sites.attemptOf(step("a", "probe"))).toEqual({
        n: 1,
        engine: "fake",
        identity: "anonymous",
        route: "proxy",
        strategy: "tv",
        siteProof: "sent",
      });
      // The next attempt on the route asks the same minter.
      yield* TestClock.adjust("10 seconds");
      yield* probe("b", "https://www.youtube.com/watch?v=bbbbbbbbbbb");
      const b = yield* call;
      expect(yield* b.run.siteProof!("visitor-2")).toEqual(Option.some("proof-1:visitor-2"));
      expect(m.spawned).toHaveLength(1);
      // A site that demands none gets no way to ask (Start now: both probe
      // slots are taken).
      yield* probe("c", "https://example.org/c", { extra: 1 });
      expect((yield* call).run.siteProof).toBeUndefined();
    }),
);

// YouTube refuses the anonymous minter's proof signed in, and a signed-in
// download that asks still gets the top picture from a client that needs
// none (measured 2026-12-01): the attempt is given no way to ask, so it
// says nothing it can't know.
it.effect(
  "a signed-in YouTube attempt gets no way to ask for a site proof, needs no minter and raises no notice",
  () =>
    Effect.gen(function* () {
      const m = minterProcesses();
      const { sites, probe, call, step, signInSettings, push, notices } = yield* proofSetup(m, {
        _tag: "hold",
        hold: bgutilsSettingUp,
      });
      signInSettings.use = "always";
      yield* push("youtube", [{ name: "SID", value: "s3cret", domain: ".youtube.com", path: "/" }]);
      expect(yield* probe("a", ytVideo)).toEqual({ _tag: "started" });
      const a = yield* call;
      expect(a.run.siteProof).toBeUndefined();
      expect(m.spawned).toHaveLength(0);
      const attempt = sites.attemptOf(step("a", "probe"));
      expect(attempt).toMatchObject({ identity: "signed_in" });
      expect(attempt).not.toHaveProperty("siteProof");
      expect(notices).toEqual([]);
    }),
);

it.effect(
  "an ask no proof answers by the deadline goes on without one, and its task gets the notice",
  () =>
    Effect.gen(function* () {
      const m = minterProcesses();
      m.state.mode = "silent";
      const { sites, probe, call, step, notices } = yield* proofSetup(m);
      yield* probe("a", ytVideo);
      const a = yield* call;
      const asked = yield* Effect.forkChild(a.run.siteProof!("visitor-1"));
      yield* TestClock.adjust(`${DEADLINE / 1000} millis`);
      expect(yield* Fiber.join(asked)).toEqual(Option.none());
      expect(sites.attemptOf(step("a", "probe"))?.siteProof).toBe("none");
      expect(notices).toEqual([
        { task: "a", code: "site_proof_missing", params: { site: "youtube" } },
      ]);
    }),
);

it.effect("a probe waiting on a site-proof ask is not silent while the minter works", () =>
  Effect.gen(function* () {
    const m = minterProcesses();
    m.state.mode = "silent";
    const { probe, call, end } = yield* proofSetup(m);
    yield* probe("a", ytVideo);
    const a = yield* call;
    const quiet = 2 * 60_000 + ((yield* a.run.spacing.get) ?? 0);
    yield* TestClock.adjust("100 seconds");
    const asked = yield* Effect.forkChild(a.run.siteProof!("visitor-1"));
    yield* TestClock.adjust(`${DEADLINE / 1000} millis`);
    expect(yield* Fiber.join(asked)).toEqual(Option.none());
    expect(yield* Deferred.isDone(a.closed)).toBe(false);
    yield* TestClock.adjust(quiet - 1);
    expect(yield* Deferred.isDone(a.closed)).toBe(false);
    yield* TestClock.adjust(1);
    expect(yield* end).toMatchObject(backedOff("a"));
  }),
);

it.effect("a minter that fails costs one BotGuard run until a while has passed", () =>
  Effect.gen(function* () {
    const m = minterProcesses();
    m.state.mode = "fail";
    const { probe, call } = yield* proofSetup(m);
    yield* probe("a", ytVideo);
    const a = yield* call;
    expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.none());
    expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.none());
    expect(m.spawned).toHaveLength(1);
    m.state.mode = "ready";
    yield* TestClock.adjust(`${FAILED_FOR / 1000} millis`);
    expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.some("proof-2:visitor-1"));
  }),
);

it.effect(
  "a fresh minter takes over before the integrity token runs out, and one no ask needs stops",
  () =>
    Effect.gen(function* () {
      const m = minterProcesses();
      m.state.ttl = (MARGIN + 5 * 60 * 1_000_000) / 1_000_000;
      const { probe, call } = yield* proofSetup(m);
      yield* probe("a", ytVideo);
      const a = yield* call;
      expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.some("proof-1:visitor-1"));
      yield* TestClock.adjust("5 minutes");
      expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.some("proof-2:visitor-1"));
      yield* Deferred.await(m.spawned[0]!.closed);
      yield* TestClock.adjust(`${IDLE / 1000} millis`);
      yield* Deferred.await(m.spawned[1]!.closed);
    }),
);

it.effect(
  "only a bot check met with a proof drops its minter, so the next proof comes from a fresh BotGuard run",
  () =>
    Effect.gen(function* () {
      const m = minterProcesses();
      const { sites, probe, call, finish, step } = yield* proofSetup(m);
      const attempt = (task: string, error: string) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("10 seconds");
          yield* probe(task, ytVideo);
          const c = yield* call;
          const proof = yield* c.run.siteProof!("visitor-1");
          yield* finish(c, {
            error: { _tag: "engine_error", code: error, class: { _tag: "final" } },
          });
          return proof;
        });
      expect(yield* attempt("a", "network")).toEqual(Option.some("proof-1:visitor-1"));
      // The step's next attempt counts on.
      expect(yield* attempt("a", "bot_check")).toEqual(Option.some("proof-1:visitor-1"));
      expect(sites.attemptOf(step("a", "probe"))?.n).toBe(2);
      yield* Deferred.await(m.spawned[0]!.closed);
      expect(yield* attempt("b", "network")).toEqual(Option.some("proof-2:visitor-1"));
    }),
);

it.effect("an anonymous YouTube step waits while the minter's tool is set up", () =>
  Effect.gen(function* () {
    const m = minterProcesses();
    const { probe } = yield* proofSetup(m, { _tag: "hold", hold: bgutilsSettingUp });
    expect(yield* probe("a", ytVideo)).toMatchObject({
      _tag: "hold",
      hold: { code: "tool_setup" },
    });
  }),
);

it.effect(
  "a minter that can't be set up leaves anonymous YouTube steps going on without proofs",
  () =>
    Effect.gen(function* () {
      const m = minterProcesses();
      const { probe, call, notices } = yield* proofSetup(m, {
        _tag: "failed",
        failure: {
          code: "tool_blocked",
          params: { tool: "bgutils", version: "1", path: "/data/tools" },
        },
      });
      expect(yield* probe("a", ytVideo)).toEqual({ _tag: "started" });
      const a = yield* call;
      expect(yield* a.run.siteProof!("visitor-1")).toEqual(Option.none());
      expect(m.spawned).toHaveLength(0);
      expect(notices.map((n) => n.code)).toEqual(["site_proof_missing"]);
    }),
);

// ---- Thumbnails for clients (see docs/adr/0011-every-request-on-the-users-route.md): the picture a client shows for an
// item, the one nearest 480 px wide, fetched on the route, anonymous, and
// kept in the data folder until the item's link to it changes or the cache
// evicts it; against the fixture site through its deny proxy.

// A picture the fixture site serves, `size` bytes of its own.
const picture = (id: string, width: number, type = "image/jpeg", size = 2048) => ({
  id,
  ext: type === "image/jpeg" ? "jpg" : "bin",
  type,
  width,
  height: Math.round((width * 9) / 16),
  bytes: fixtureSite.contentOf(`picture-${id}-${width}`, size),
});
// A fixture item serving `pictures`, the best last.
const pictured = (
  id: string,
  pictures: ReadonlyArray<fixtureSite.Thumbnail>,
): fixtureSite.Item => ({
  ...small(id),
  thumbnails: pictures,
});
// How many times the site served one of an item's pictures.
const shown = (site: fixtureSite.Site, item: string, picture: string) =>
  site.requests.filter((r) => r === `GET /item/${item}/thumbnail/${picture}`).length;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
// What a client gets for a picture the site served: its bytes, type and
// revision, the bytes' hash.
const served = (p: fixtureSite.Thumbnail) => ({
  _tag: "thumbnail",
  type: p.type,
  bytes: Buffer.from(p.bytes),
  revision: sha256(p.bytes),
});
// A probe through the fake downloader whose offer of the item at `link`
// lists `thumbnails`, kept as the item's fresh offer.
const probedWithPictures = (
  h: Effect.Success<ReturnType<typeof setupWith>>,
  task: string,
  link: string,
  thumbnails: Learned["offer"]["thumbnails"],
) =>
  Effect.gen(function* () {
    yield* h.probe(task, link);
    const c = yield* h.call;
    const p = probed(link);
    if (p._tag !== "probed") throw new Error("a probe's answer");
    yield* h.finish(c, {
      ok: { ...p, probed: { ...p.probed, offer: { ...p.probed.offer, thumbnails } } },
    });
  });

it.effect(
  "an item's thumbnail is the one nearest at or above 480 px wide, else the widest, fetched once on the route and kept across a restart, which a probed item's link survives too",
  () =>
    Effect.gen(function* () {
      const narrow = [picture("m", 160), picture("s", 96)];
      const wide = [
        picture("a", 320),
        picture("e", 400),
        picture("b", 1280),
        picture("c", 640),
        picture("d", 960),
      ];
      const site = yield* fixtureSiteOf([pictured("one", wide), pictured("two", narrow)]);
      const h = yield* setupWith(undefined, [fixture]);
      const { set, probe, end } = h;
      set.route = viaProxy(site);
      const one = { site: "fixture", id: "one" };
      yield* probe("a", fixtureSite.link("one"));
      yield* end;
      yield* probe("b", fixtureSite.link("two"));
      yield* end;
      expect(yield* h.sites.thumbnail(one)).toEqual(served(wide[3]!));
      // Served again from the cache, asking the site nothing, after a
      // restart too, which forgets every fresh offer; an item probed
      // before it and never shown yet is still pictured.
      expect(yield* h.sites.thumbnail(one)).toEqual(served(wide[3]!));
      yield* h.restart;
      expect(yield* h.sites.thumbnail(one)).toEqual(served(wide[3]!));
      expect(yield* h.sites.thumbnail({ site: "fixture", id: "two" })).toEqual(served(narrow[0]!));
      expect(["a", "e", "b", "c", "d"].map((p) => shown(site, "one", p))).toEqual([0, 0, 0, 1, 0]);
      expect(shown(site, "two", "m")).toBe(1);
    }),
);

// A thumbnail is shown to whoever looks, so its request never tells the
// site who the user is (see docs/adr/0011-every-request-on-the-users-route.md).
it.effect(
  "a thumbnail goes out anonymous at a site signed in whose downloads start signed in",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([pictured("one", [picture("t", 480)])]);
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      h.signInSettings.use = "always";
      yield* h.push("fixture", [site.signIn("alice")]);
      yield* h.probe("a", fixtureSite.link("one"));
      yield* h.end;
      expect((yield* h.sites.thumbnail({ site: "fixture", id: "one" }))._tag).toBe("thumbnail");
      expect(shown(site, "one", "t")).toBe(1);
      expect(signedPaths(site)).toEqual(["/item/one alice"]);
    }),
);

// A thumbnail is a picture on the site's own page to the site, as a real
// Firefox loads one (test/captured/firefox-requests.json): here over the
// fixture site's plain http, which Firefox sends no Fetch Metadata, from
// the page its rule names on the same origin.
it.effect("a thumbnail asks the site what Firefox asks for a picture on the site's page", () =>
  Effect.gen(function* () {
    const site = yield* fixtureSiteOf([pictured("one", [picture("t", 480)])]);
    const h = yield* setupWith(undefined, [fixture]);
    h.set.route = viaProxy(site);
    yield* h.probe("a", fixtureSite.link("one"));
    yield* h.end;
    expect((yield* h.sites.thumbnail({ site: "fixture", id: "one" }))._tag).toBe("thumbnail");
    // The referer is the rule's page, whole, as on the same origin.
    const firefox = firefoxSent(firefoxRequests.requests.imageSameOriginInsecure.rawHeaders).map(
      ([n, v]) => [n, n === "referer" ? "http://fixture.test/home" : v] as const,
    );
    const heard = site.heard[site.requests.indexOf("GET /item/one/thumbnail/t")]!;
    expect(firefoxSent(heard)).toEqual(firefox);
  }),
);

it("a direct route's thumbnail lookup refuses an address of this machine or a private network, and passes a public one", async () => {
  const lookup = (host: string) =>
    new Promise<string>((resolve) =>
      guardedLookup(host, {}, (err, address) =>
        resolve(err === null ? String(address) : "refused"),
      ),
    );
  expect(await lookup("127.0.0.1")).toBe("refused");
  expect(await lookup("10.1.2.3")).toBe("refused");
  expect(await lookup("::1")).toBe("refused");
  expect(await lookup("::ffff:192.168.1.1")).toBe("refused");
  expect(await lookup("93.184.216.34")).toBe("93.184.216.34");
  expect(await lookup("2606:2800:220:1::")).toBe("2606:2800:220:1::");
});

it.effect("a thumbnail kept for an item is fetched again once the item's link to it changes", () =>
  Effect.gen(function* () {
    const first = picture("first", 480);
    const next = picture("next", 480);
    const site = yield* fixtureSiteOf([pictured("one", [first, next])]);
    const h = yield* setup;
    h.set.route = viaProxy(site);
    const link = fixtureSite.link("one");
    const at = (p: fixtureSite.Thumbnail) => ({
      id: p.id,
      width: p.width,
      url: `${link}/thumbnail/${p.id}`,
    });
    yield* probedWithPictures(h, "a", link, [at(first)]);
    const one = { site: "fixture", id: "one" };
    expect(yield* h.sites.thumbnail(one)).toEqual(served(first));
    // The item's offer, probed again once the fresh one ran out, links another.
    yield* TestClock.adjust("61 minutes");
    yield* probedWithPictures(h, "b", link, [at(next)]);
    expect(yield* h.sites.thumbnail(one)).toEqual(served(next));
    expect(yield* h.sites.thumbnail(one)).toEqual(served(next));
    expect([shown(site, "one", "first"), shown(site, "one", "next")]).toEqual([1, 1]);
  }),
);

it.effect(
  "a thumbnail at this machine or a private address, over plain http, or served as no picture, is refused",
  () =>
    Effect.gen(function* () {
      const page = picture("page", 480, "text/html");
      const site = yield* fixtureSiteOf([pictured("one", [page])]);
      const h = yield* setup;
      h.set.route = viaProxy(site);
      const refused = { _tag: "failed", failure: { code: "engine_error" } };
      const links = [
        "https://127.0.0.1/t.jpg",
        "https://[::1]/t.jpg",
        "https://[::ffff:127.0.0.1]/t.jpg",
        "https://10.1.2.3/t.jpg",
        "https://192.168.0.1/t.jpg",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost/t.jpg",
        "https://LocalHost./t.jpg",
      ];
      for (const [i, url] of links.entries()) {
        const link = fixtureSite.link(`p${i}`);
        yield* probedWithPictures(h, `p${i}`, link, [{ id: "t", width: 480, url }]);
        expect(yield* h.sites.thumbnail({ site: "fixture", id: `p${i}` })).toMatchObject(refused);
      }
      // Plain http only from the fixture site's own hosts, as its rule allows.
      yield* probedWithPictures(h, "h", fixtureSite.link("h"), [
        { id: "t", width: 480, url: "http://images.example.org/t.jpg" },
      ]);
      expect(yield* h.sites.thumbnail({ site: "fixture", id: "h" })).toMatchObject(refused);
      // None of them reached the route.
      expect(site.denied).toEqual([]);
      // A page served in place of a picture is never handed to a client.
      yield* probedWithPictures(h, "one", fixtureSite.link("one"), [
        { id: "page", width: 480, url: `${fixtureSite.link("one")}/thumbnail/page` },
      ]);
      expect(yield* h.sites.thumbnail({ site: "fixture", id: "one" })).toMatchObject(refused);
      expect(shown(site, "one", "page")).toBe(1);
    }),
);

it.effect(
  "past the cache's budget the least recently served thumbnail goes, and is fetched again",
  () =>
    Effect.gen(function* () {
      const size = 2048;
      const ids = ["one", "two", "three"];
      const pictures = ids.map((id) => picture(id, 480, "image/jpeg", size));
      const site = yield* fixtureSiteOf(ids.map((id, i) => pictured(id, [pictures[i]!])));
      // Room for two.
      const { set, sites, probe, end, dir } = yield* setupWith(
        undefined,
        [fixture],
        undefined,
        undefined,
        2.5 * size,
      );
      set.route = viaProxy(site);
      for (const id of ids) {
        yield* probe(id, fixtureSite.link(id));
        yield* end;
      }
      const get = (i: number) => sites.thumbnail({ site: "fixture", id: ids[i]! });
      expect(yield* get(0)).toEqual(served(pictures[0]!));
      expect(yield* get(1)).toEqual(served(pictures[1]!));
      // `one` served again, so `two` is the least recently served.
      expect(yield* get(0)).toEqual(served(pictures[0]!));
      expect(yield* get(2)).toEqual(served(pictures[2]!));
      expect(fs.readdirSync(path.join(dir, "thumbnails"))).toHaveLength(2);
      expect(yield* get(0)).toEqual(served(pictures[0]!));
      expect(yield* get(1)).toEqual(served(pictures[1]!));
      expect(ids.map((id) => shown(site, id, id))).toEqual([1, 2, 1]);
    }),
);

it.effect("an entry's thumbnail comes from its list's listing, before any probe of its item", () =>
  Effect.gen(function* () {
    const pictures = [picture("small", 120), picture("medium", 480), picture("large", 1280)];
    const site = yield* fixtureSiteOf(
      [pictured("one", pictures), small("two")],
      [playlistOf("pl", ["one", "two"])],
    );
    const { set, sites, probe, end } = yield* setupWith(undefined, [fixture]);
    set.route = viaProxy(site);
    yield* probe("a", fixtureSite.listLink("pl"), { walk: walkOf([]).walk });
    yield* end;
    expect(yield* sites.thumbnail({ site: "fixture", id: "one" })).toEqual(served(pictures[1]!));
    // An entry its listing shows no picture for has none.
    expect(yield* sites.thumbnail({ site: "fixture", id: "two" })).toEqual({ _tag: "absent" });
    expect(asked(site, "one")).toBe(0);
  }),
);

it.effect(
  "a site limiting its thumbnails holds them, asking it nothing more until the limit ends",
  () =>
    Effect.gen(function* () {
      const p = picture("p", 480);
      const site = yield* fixtureSiteOf([pictured("one", [p])]);
      const { set, sites, probe, end } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      yield* probe("a", fixtureSite.link("one"));
      yield* end;
      const one = { site: "fixture", id: "one" };
      site.rateLimit(true, 60);
      expect(yield* sites.thumbnail(one)).toMatchObject({
        _tag: "hold",
        hold: { code: "cooldown", until: 60 * S },
      });
      site.rateLimit(false);
      expect(yield* sites.thumbnail(one)).toMatchObject({
        _tag: "hold",
        hold: { code: "cooldown" },
      });
      expect(shown(site, "one", "p")).toBe(1);
      yield* TestClock.adjust("61 seconds");
      expect(yield* sites.thumbnail(one)).toEqual(served(p));
      expect(shown(site, "one", "p")).toBe(2);
    }),
);

// The Flatpak as shipped shares no browser's folder and no keyring.
// The `/.flatpak-info` texts are hand-written, modeled on
// flatpak-metadata(5); the desktop variables on GNOME's and KDE Plasma's
// sessions; the folders and keyrings are yt-dlp's (cookies.py).
it("a browser read inside the Flatpak that failed or left out cookies it couldn't decrypt says what its sandbox must share, the keyring only where yt-dlp takes the key from it and the sandbox lacks it, and nothing where the key is KWallet's or where yt-dlp found the store and failed all the same; a read that worked is as it was", () => {
  const id = "io.github.antonio_orionus.Arroxy";
  const info = (filesystems: string, bus = "") =>
    [
      "[Application]",
      `name=${id}`,
      "",
      "[Context]",
      `filesystems=xdg-download;${filesystems}`,
      "",
      "[Session Bus Policy]",
      bus,
      "",
    ].join("\n");
  const at = (i: string) => flatpakOf(i, {}, "/home/jo");
  const gnome = { XDG_CURRENT_DESKTOP: "ubuntu:GNOME" };
  const plasma = { XDG_CURRENT_DESKTOP: "KDE", KDE_SESSION_VERSION: "6" };
  const failed = {
    _tag: "unreadable",
    reason: "could not find chrome cookies database",
    notFound: true,
  } as const;
  const noKey = { _tag: "read", text: "", undecrypted: "no key" } as const;
  const firefox = [
    "xdg-config/mozilla/firefox:ro",
    "~/.mozilla/firefox:ro",
    "~/.var/app/org.mozilla.firefox/config/mozilla/firefox:ro",
    "~/.var/app/org.mozilla.firefox/.mozilla/firefox:ro",
    "~/snap/firefox/common/.mozilla/firefox:ro",
  ];
  expect(inFlatpak(failed, at(info("")), { name: "firefox" }, gnome)).toEqual({
    ...failed,
    flatpak: {
      share: {
        files: firefox,
        keyring: false,
        command: `flatpak override --user ${firefox.map((f) => `--filesystem=${f}`).join(" ")} ${id}`,
      },
    },
  });
  // A profile given as a folder is the folder to share.
  expect(
    inFlatpak(failed, at(info("")), { name: "firefox", profile: "/media/jo/ff" }, gnome),
  ).toMatchObject({ flatpak: { share: { files: ["/media/jo/ff:ro"] } } });
  // Chrome on GNOME with its folder shared and no keyring.
  expect(
    inFlatpak(noKey, at(info("xdg-config/google-chrome:ro;")), { name: "chrome" }, gnome),
  ).toEqual({
    ...noKey,
    flatpak: {
      share: {
        files: ["xdg-config/google-chrome:ro"],
        keyring: true,
        command: `flatpak override --user --filesystem=xdg-config/google-chrome:ro --talk-name=org.freedesktop.secrets ${id}`,
      },
    },
  });
  // On KDE no share helps, so none is asked for, the folder included.
  expect(inFlatpak(failed, at(info("")), { name: "chrome" }, plasma)).toEqual({
    ...failed,
    flatpak: {},
  });
  // Everything shared and still failing: the Flatpak's, with nothing to share.
  expect(
    inFlatpak(
      noKey,
      at(info("xdg-config/google-chrome:ro;", "org.freedesktop.secrets=talk")),
      { name: "chrome" },
      gnome,
    ),
  ).toEqual({ ...noKey, flatpak: {} });
  // A read that found Firefox's store in the one root it shares and failed
  // all the same: yt-dlp's reason, no folder to share.
  const locked = { _tag: "unreadable", reason: "database is locked" } as const;
  expect(inFlatpak(locked, at(info("~/.mozilla/firefox:ro;")), { name: "firefox" }, gnome)).toEqual(
    { ...locked, flatpak: {} },
  );
  const read = { _tag: "read", text: "# Netscape HTTP Cookie File" } as const;
  expect(inFlatpak(read, at(info("")), { name: "chrome" }, gnome)).toBe(read);
});

// The Browser source's read inside the Flatpak runs yt-dlp on the
// host's config folder, where the browser keeps its profiles, and comes
// back with what the sandbox must share.  The `/.flatpak-info` is
// hand-written, modeled on flatpak-metadata(5): the sandbox as shipped;
// yt-dlp's error on cookies.py's (2026.08.19).
it.effect(
  "the Browser source's read inside the Flatpak runs yt-dlp with the host's config folder as XDG_CONFIG_HOME and returns what the sandbox must share",
  () =>
    Effect.gen(function* () {
      const commands: Array<Command> = [];
      const error =
        "ERROR: could not find firefox cookies database in '/home/jo/.config/mozilla/firefox'";
      const host = {
        ensureTool: () =>
          Effect.succeed({
            _tag: "ready",
            ref: {
              tool: "yt-dlp",
              version: "2026.10.26",
              dir: "/data/tools/yt-dlp",
              files: { "yt-dlp": "/data/tools/yt-dlp/yt-dlp" },
            },
          } as const),
        spawner: Layer.succeed(Spawner, {
          spawn: (c) =>
            Effect.sync(() => {
              commands.push(c);
              return {
                stdin: Sink.drain,
                stdout: Stream.empty,
                stderr: Stream.make(error),
                exit: Effect.succeed(1),
              };
            }),
        }),
      };
      const flatpak = flatpakOf(
        "[Application]\nname=io.github.antonio_orionus.Arroxy\n\n[Context]\nfilesystems=xdg-download;\n",
        { HOST_XDG_CONFIG_HOME: "/srv/jo/config" },
        "/home/jo",
      );
      const read = yield* browserReader(host, tempFolder("sites"), flatpak)({ name: "firefox" });
      expect(commands.map((c) => c.env?.["XDG_CONFIG_HOME"])).toEqual(["/srv/jo/config"]);
      expect(read).toMatchObject({
        _tag: "unreadable",
        reason: error.slice("ERROR: ".length),
        flatpak: { share: { keyring: false } },
      });
      expect(read._tag === "unreadable" ? read.flatpak?.share?.files : undefined).toContain(
        "~/.mozilla/firefox:ro",
      );
    }),
);

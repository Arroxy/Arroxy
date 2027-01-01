import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { messageOf, postLinkOf } from "@arroxy/engine-gallerydl/gallerydl";
import { refuses } from "@arroxy/manifest/manifest";
import * as http from "node:http";
import * as http2 from "node:http2";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as tls from "node:tls";
import { selfSigned } from "@arroxy/dev/selfSigned";
import { tempFolder } from "@arroxy/dev/temp";
import type {
  Continues,
  Downloader,
  DownloaderReport as Report,
  Instance,
  Playable,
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
import { FAILED_FOR, IDLE, MARGIN } from "../src/minter.ts";
import type { Readied } from "../src/tools.ts";
import { SpawnScope } from "../src/spawner.ts";
import { testOrders } from "./testOrders.ts";
import { fixture } from "@arroxy/engine-fixture/fixture";
import * as fixtureSite from "@arroxy/fixture-site/site";
import { beforeEach, expect, it, vi } from "@effect/vitest";
import {
  type Cause,
  Clock,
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
import { ChosenAt, makeDispatcher } from "../src/dispatcher.ts";
import { shiftedClock } from "../src/clock.ts";
import type { GiveUpAfter } from "../src/giving-up.ts";
import { folderOffline, type Host, type HostSettings, makeHost } from "../src/host.ts";
import { makeStampClock } from "../src/clock.ts";
import { linkHostMissing, type NameAnswer } from "../src/hostNames.ts";
import { decodeStrict } from "@arroxy/contract/decode";
import { Hold as ContractHold } from "@arroxy/contract/outcomes";
import { holdView } from "../src/hold-view.ts";
import type { Hold, StepRef } from "../src/model.ts";
import type { Route } from "../src/settings.ts";
import type { OwnLimits } from "../src/site-gates.ts";
import { now, rfc3339 } from "../src/time.ts";
import type { ItemKey } from "../src/library.ts";
import { makeHub } from "../src/hub.ts";
import type { Looks } from "../src/connections.ts";
import {
  type BrowserSetting,
  type Cookie,
  cookiesTxt,
  makeSignIns,
  type Mode,
  siteOfSignInKey,
} from "../src/signins.ts";
import { fileOps, makeFiles } from "../src/files.ts";
import { flatpakOf } from "@arroxy/os/flatpak";
import { toolsRoute } from "../src/routes.ts";
import {
  type FetchData,
  guardedLookup,
  browserReader,
  inFlatpak,
  makeSites,
  type PageAnswer,
  type Probed,
  type OwnEnded,
  type OwnLimit,
  type SitesWalk,
  type WalkRow,
  siteRules,
} from "../src/sites.ts";
import { openFresh } from "./fresh.ts";
import type { CommentsRead, PageFailure, PageRead, Reader } from "@arroxy/pages/reader";
import { recognize as recognizeYoutube } from "@arroxy/pages-youtube/reader";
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
  readonly call: "probe" | "fetch" | "play";
  readonly link: string;
  readonly run: Run;
  readonly route: Route;
  readonly range?: Range;
  readonly fresh?: true;
  readonly walk?: Walk;
  readonly own?: string;
  readonly given?: true;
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
      "bsky.app",
      "newsroom.tiktok.com",
    ].includes(host) ||
    host === "soundcloud.com" ||
    host === "nebula.tv" ||
    host === "odysee.com" ||
    host.endsWith(".bandcamp.com")
  );
};
const fake = (calls: Queue.Queue<Call>): Downloader => ({
  id: "fake",
  leaves: () => () => [],
  claims: (link) => (claimed(link) ? "yes" : "no"),
  routes: ["direct", "http_proxy", "socks_proxy"],
  tools: { probe: [], fetch: [] },
  live: { spacing: false },
  seeds: false,
  filtersAtSite: [],
  open: ({ route }) =>
    Effect.succeed<Instance>({
      probe: ({ link, walk, own, given, run, report }) =>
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
            ...(given === undefined ? {} : { given }),
          });
          return (yield* Deferred.await(end)) as Probe;
        }),
      fetch: ({ run, range, fresh, report }) =>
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
            ...(fresh === undefined ? {} : { fresh }),
            end,
            closed,
          });
          return (yield* Deferred.await(end)) as ReadonlyArray<Fetched>;
        }),
      // As the look-up's data says; the download's own link goes on unchecked, as
      // at a site that refuses the check.
      continues: ({ data, newLink }) =>
        Effect.succeed(
          newLink
            ? ((data as { readonly continues?: Continues } | null)?.continues ?? "cannot")
            : "yes",
        ),
      play: ({ run }) =>
        Effect.gen(function* () {
          const end = yield* Deferred.make<unknown, DownloaderError>();
          const closed = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
          yield* Queue.offer(calls, {
            call: "play",
            link: "",
            run,
            route,
            report: undefined as never,
            end,
            closed,
          });
          return (yield* Deferred.await(end)) as ReadonlyArray<Playable>;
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

// Whether a step held as `held` was woken by one of the keys emitted.
const woke = (keys: ReadonlyArray<string>, held: { readonly _tag: string; readonly hold?: Hold }) =>
  held.hold !== undefined && held.hold.keys.some((k) => keys.includes(k));

// An account's hour at `site`, all but used up by starts from just after `at`.
const fillHour = (sql: Effect.Success<typeof setup>["sql"], site: string, at: number) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO sites_accounts (id, site) SELECT 'known', ${site}
      WHERE NOT EXISTS (SELECT 1 FROM sites_accounts WHERE site = ${site})`;
    yield* sql`INSERT INTO sites_starts (site, account, search, at)
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 40)
      SELECT a.site, a.id, 0, ${at} + i FROM n JOIN sites_accounts a ON a.site = ${site}`;
  });

// Each pause is drawn from the middle of its range, so a test knows when it ends.
beforeEach(() => void vi.spyOn(Math, "random").mockReturnValue(0.5));

// What a look-up at `site` gives its downloads to start from.
const lookedUp = (h: Effect.Success<typeof setup>, link = "https://example.org/looked-up") =>
  Effect.gen(function* () {
    yield* h.probe("looked-up", link);
    const { e } = yield* h.finish(yield* h.call, { ok: probed(link) });
    yield* TestClock.adjust("1 minute");
    return (e as { readonly value: Probed }).value.fetchData;
  });

// A temp data folder with the core's database in it, migrated.
const dataFolder = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-sites-"))),
    // Retried: on a loaded Mac the removal meets a transient ENOTEMPTY,
    // which Node's `rm` retries only when asked to, though by then the
    // scope has closed Sites, its attempts and the database.
    (d) => Effect.promise(() => fs.promises.rm(d, { recursive: true, force: true, maxRetries: 5 })),
  );
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  // The core's own stamp clock, which writes: a Try now's `tryAt` is one.
  return { dir, sql: db.sql, snapshot: db.snapshot, stamp: makeStampClock(db.sql) };
});

// `engines`: the downloaders Sites gets in place of the fake; `budget`,
// what its fresh offers may hold in place of the shipped budget;
// `thumbnailBudget`, what its thumbnail cache may; `looks`, how its
// connections are looked at.
// `restart` drains Sites and makes another over the same data folder, as
// the next daemon would; `sites` is the one made last.
const setupWith = (
  host?: HostSettings,
  // Or made with the harness's call queue, as `fake` is.
  engines?: ReadonlyArray<Downloader> | ((calls: Queue.Queue<Call>) => ReadonlyArray<Downloader>),
  budget?: number,
  hostWith?: Partial<
    Pick<
      Host,
      | "ensureTool"
      | "inUse"
      | "versionSetUp"
      | "lookForNewerTools"
      | "toolLooks"
      | "spawner"
      | "answered"
      | "linkHostMissing"
    >
  >,
  thumbnailBudget?: number,
  pageReaders?: ReadonlyArray<Reader>,
  looks?: Looks,
) =>
  Effect.gen(function* () {
    const { dir, sql, snapshot, stamp } = yield* dataFolder;
    const keys: Array<string> = [];
    // The notices Sites reports, as Tasks' `onNotice` receives them.
    const notices: Array<{ readonly task: string; readonly code: string; readonly params: Json }> =
      [];
    // `emitted.next`: completes as the next key does.
    const emitted: { next?: { readonly key: string; readonly got: Deferred.Deferred<void> } } = {};
    const hearing = new Set<(k: string) => void>();
    // The steps held on a key, and what offers one of them again, as the
    // Dispatcher does: `goingOn`'s.
    const line: {
      heldOn: (key: string) => ReadonlyArray<StepRef>;
      reoffer: (step: StepRef) => void;
    } = { heldOn: () => [], reoffer: () => {} };
    const onKey = (k: string) =>
      Effect.suspend(() => {
        keys.push(k);
        for (const hear of hearing) hear(k);
        return emitted.next?.key === k
          ? Effect.asVoid(Deferred.succeed(emitted.next.got, undefined))
          : Effect.void;
      });
    const set: {
      route: Route;
      // The route to one address, where it isn't `route`.
      routeOf?: (link: string) => Route | undefined;
      giveUpAfter: GiveUpAfter;
      otherSites: OwnLimits;
      connections?: number;
      siteKeys: Record<string, string>;
      // Whether a check on the route finds a host answering: the network
      // as Host sees it, never the real one.
      hostAnswers: boolean;
      // How many checks of a host it made.
      hostChecks: number;
      // The next check of a host waits, begun, until the test lets it go on.
      hostCheck?: {
        readonly entered: Deferred.Deferred<void>;
        readonly go: Deferred.Deferred<void>;
      };
    } = {
      route: { _tag: "direct" },
      giveUpAfter: "day",
      otherSites: {},
      siteKeys: {},
      hostAnswers: true,
      hostChecks: 0,
    };
    // `pause.next`: the next attempt waits as it asks for its host, past the
    // look at whether its site is closed, until the test lets it go on.
    const pause: {
      next?: { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> };
    } = {};
    const settings = {
      routeTo: (link: string) => Effect.sync(() => set.routeOf?.(link) ?? set.route),
      giveUpAfter: Effect.sync(() => set.giveUpAfter),
      otherSites: Effect.sync(() => set.otherSites),
      connections: Effect.sync(() => set.connections),
      titleLanguage: (asked: string | undefined) => Effect.succeed(asked ?? "en"),
      siteKey: (site: string) => Effect.sync(() => set.siteKeys[site]),
    };
    // `asking.next`: the next folder check waits, after the attempt ended,
    // until the test lets it go on.
    const asking: {
      next?: { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> };
    } = {};
    // Each line that was told it says something else (`Hold.line`).
    let sites: Effect.Success<ReturnType<typeof makeSites>>;
    const told: Array<string> = [];
    // The queue whose steps Host tells apart, once a test has one.
    const queued: { by?: Effect.Success<ReturnType<typeof makeDispatcher>> } = {};
    const base = makeHost(onKey, undefined, {
      mounts: fixedMounts,
      dispatcher: () => queued.by,
      linkHostMissing: hostWith?.linkHostMissing ?? (() => Effect.succeed(false)),
      hostAnswers: () =>
        Effect.suspend(() => {
          set.hostChecks++;
          const p = set.hostCheck;
          delete set.hostCheck;
          const answer = Effect.sync(() => set.hostAnswers);
          return p === undefined
            ? answer
            : Effect.andThen(
                Effect.andThen(Deferred.succeed(p.entered, undefined), Deferred.await(p.go)),
                answer,
              );
        }),
      ...(host === undefined ? {} : { settings: host }),
    });
    // Folders whose drive is away.
    const gone = new Set<string>();
    const runFolderState: typeof base.runFolderState = (...args) => {
      if (gone.has(args[0]))
        return Effect.succeed({
          _tag: "hold",
          state: "offline",
          hold: folderOffline(args[0], args[1]),
        });
      const p = asking.next;
      if (p === undefined) return base.runFolderState(...args);
      delete asking.next;
      return Effect.andThen(
        Effect.andThen(Deferred.succeed(p.entered, undefined), Deferred.await(p.go)),
        base.runFolderState(...args),
      );
    };
    const calls = yield* Queue.unbounded<Call>();
    const ended = yield* Queue.unbounded<{
      readonly task: string;
      readonly e: OwnEnded<unknown>;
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
      erasing: (deletion) => deletion,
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
      profiled: Effect.succeed([]),
      onKey: (key) =>
        Effect.andThen(
          onKey(key),
          Effect.suspend(() => {
            const site = siteOfSignInKey(key);
            return site === undefined
              ? Effect.void
              : (sites?.signInChanged(site, false) ?? Effect.void);
          }),
        ),
      onMode: (site) => Effect.suspend(() => sites?.signInChanged(site, true) ?? Effect.void),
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
    // Each task Sites told its probe went quiet or reported again.
    const quieted: Array<string> = [];
    // `leasing.next`: the next lease waits, its answer made, until the test
    // lets it go on.
    const leasing: {
      next?: { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> };
    } = {};
    const lease: typeof base.lease = (...args) =>
      Effect.flatMap(base.lease(...args), (l) => {
        const p = leasing.next;
        if (p === undefined) return Effect.succeed(l);
        delete leasing.next;
        return Effect.as(
          Effect.andThen(Deferred.succeed(p.entered, undefined), Deferred.await(p.go)),
          l,
        );
      });
    const make = makeSites({
      rules,
      host: {
        ...base,
        runFolderState,
        lease,
        hostWait: (...args) =>
          Effect.suspend(() => {
            const p = pause.next;
            delete pause.next;
            return Effect.andThen(
              p === undefined
                ? Effect.void
                : Effect.andThen(Deferred.succeed(p.entered, undefined), Deferred.await(p.go)),
              base.hostWait(...args),
            );
          }),
        refuses: (link: string) => refuses(refusing.patterns)(link),
        // The order the tools list in force gives (`orders`), which a test
        // sets as a newer list would change it.
        orders: () => orders.value,
        ...hostWith,
      },
      settings,
      onProgress: () => Effect.void,
      onQuiet: (step) => Effect.sync(() => void quieted.push(step.task)),
      onNotice: (step, code, params) =>
        Effect.sync(() => void notices.push({ task: step.task, code, params })),
      onKey,
      heldOn: (key) => line.heldOn(key),
      inLines: () => queued.by?.inLines() ?? [],
      offerLines: (of) => Effect.suspend(() => queued.by?.offerLines(of) ?? Effect.void),
      gateChanged: () => Effect.void,
      lineTold: (l) =>
        Effect.suspend(() => {
          told.push(l);
          return queued.by?.lineTold(l) ?? Effect.void;
        }),
      reoffer: (step) => Effect.sync(() => line.reoffer(step)),
      dataFolder: dir,
      sql,
      stamp,
      signIns,
      engines: typeof engines === "function" ? engines(calls) : (engines ?? [fake(calls)]),
      ...(budget === undefined ? {} : { freshBudget: budget }),
      ...(thumbnailBudget === undefined ? {} : { thumbnailBudget }),
      ...(pageReaders === undefined ? {} : { pageReaders }),
      ...(looks === undefined ? {} : { looks }),
    });
    sites = yield* make;
    // Sets a person's own limits of every site without a rule, as Settings does.
    const otherSites = (to: OwnLimits) =>
      Effect.suspend(() => {
        set.otherSites = to;
        return sites.otherSitesChanged;
      });
    const restart = Effect.gen(function* () {
      yield* sites.drain;
      sites = yield* make;
    });
    const onEnd = (task: string) => (e: OwnEnded<unknown>) => Queue.offer(ended, { task, e });
    const step = (task: string, kind: StepRef["kind"], epoch = 1): StepRef => ({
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
      readonly watching?: true;
      readonly lookUp?: true;
      readonly named?: boolean;
      readonly fromList?: string | undefined;
      readonly retriedAt?: number;
      // Its step and request when not the media's, and whether it is an
      // extra beside the task's main output.
      readonly request?: "subtitles" | "thumbnail";
      readonly role?: "extra";
      // The entry a list's look-up is of.
      readonly on?: string;
      // The download's own speed limit.
      readonly speedLimit?: number | OwnLimit;
    };
    const offerProbe = (task: string, link: string, x: Options = {}) =>
      sites.probe(
        { ...step(task, "probe", x.epoch), ...(x.on === undefined ? {} : { on: x.on }) },
        {
          link,
          ...(x.walk === undefined ? {} : { walk: x.walk }),
          ...(x.item === undefined ? {} : { item: x.item }),
          ...(x.watching === undefined ? {} : { watching: x.watching }),
          ...(x.lookUp === undefined ? {} : { lookUp: x.lookUp }),
          ...(x.named === undefined ? {} : { named: x.named }),
          ...(x.fromList === undefined ? {} : { fromList: x.fromList }),
          ...(x.retriedAt === undefined ? {} : { retriedAt: x.retriedAt }),
        },
        onEnd(task),
        x.extra ?? 0,
        x.tryAt,
      );
    // Offered again when a key of its hold woke while it was offered, as the
    // Dispatcher does.
    const again = <A extends { readonly _tag: string }, E, R>(offer: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const before = keys.length;
        const r = yield* offer;
        return woke(keys.slice(before), r) ? yield* offer : r;
      });
    const probe = (task: string, link: string, x: Options = {}) => again(offerProbe(task, link, x));
    // Waits until a key of `held`'s hold wakes, from now on.
    const wakes = (held: { readonly _tag: string; readonly hold?: Hold }) =>
      Effect.callback<void>((resume) => {
        const hear = (k: string) => {
          if (!woke([k], held)) return;
          hearing.delete(hear);
          resume(Effect.void);
        };
        hearing.add(hear);
        return Effect.sync(() => void hearing.delete(hear));
      });
    const fetch = (task: string, site: string, data: FetchData, x: Options = {}) =>
      again(
        sites.fetch(
          step(task, x.request ?? "fetch"),
          site,
          data,
          [],
          x.folder ?? dir,
          onEnd(task),
          x.extra ?? 0,
          x.tryAt,
          {
            ...(x.request === undefined ? {} : { request: x.request }),
            ...(x.role === undefined ? {} : { role: x.role }),
            ...(x.speedLimit === undefined
              ? {}
              : {
                  speedLimit:
                    typeof x.speedLimit === "number"
                      ? {
                          now: Effect.succeed(x.speedLimit),
                          told: Effect.void,
                        }
                      : x.speedLimit,
                }),
          },
        ),
      );
    // A playback's step, apart from the task's own fetch; `ready` hears the
    // formats the downloader gives.
    const play = (task: string, site: string, data: FetchData, on = "play1") =>
      sites.play(
        { task, epoch: 1, kind: "fetch", on, playing: true },
        site,
        data,
        [],
        () => Effect.void,
        onEnd(task),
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
    const pauseLease = Effect.tap(paused, (p) => Effect.sync(() => void (leasing.next = p)));
    return {
      line,
      get sites() {
        return sites;
      },
      queued,
      told,
      lines: {
        now: (l: string) => sites.standing(l),
        join: (l: string) => sites.joinLine(l),
      },
      gone,
      quieted,
      otherSites,
      restart,
      sql,
      snapshot,
      stamp,
      set,
      keys,
      emitted,
      dir,
      probe,
      fetch,
      play,
      call,
      calls,
      end,
      ended,
      finish,
      pauseNext,
      pauseFolderCheck,
      pauseLease,
      paused,
      wakes,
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

it.effect(
  "a site's gate names the account signed in as before anything was asked as it, whose limits so can be set, and says whose each number is: the person's for it, theirs for all other sites, or else Arroxy's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 3000 });
      expect((yield* h.sites.gate("youtube")).accounts).toEqual([]);
      yield* signedInAt(h, "youtube");
      const [account] = (yield* h.sites.gate("youtube")).accounts;
      expect(h.sites.knowsAccount("youtube", account!.account)).toBe(true);
      // The same number as Arroxy's, and theirs all the same.
      yield* h.sites.setLimits("youtube", account!.account, { atOnce: account!.atOnce.own });
      const { accounts, shared } = yield* h.sites.gate("youtube");
      expect(accounts).toMatchObject([{ current: true, atOnce: { by: "person" } }]);
      expect(accounts[0]!.hour.by).toBeUndefined();
      expect(shared).toBeUndefined();

      yield* h.sites.setLimits("example.org", undefined, { atOnce: 1 });
      const other = yield* h.sites.gate("example.org");
      expect(other).toMatchObject({
        shared: true,
        atOnce: { most: 1, by: "person" },
        pause: { most: 3000, by: "other_sites" },
      });
      expect(other.hour.by).toBeUndefined();
    }),
);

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

// An item the site serves later (a premiere) holds its step with no engine
// running, until the time the site gives, or for 15 minutes when it gives
// none or one that has passed; either hold reaches clients as the contract carries it.
it.effect(
  "an item the site serves later holds until its time, or 15 minutes when it gives none or one that has passed, and an ended live stream's recording still being made says so and lets Try now through",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      const held = (task: string, at?: string, liveRecording?: true) =>
        Effect.gen(function* () {
          // Past the site's spacing since the last probe.
          yield* TestClock.adjust("1 minute");
          yield* probe(task, `https://example.org/${task}`);
          const ended = yield* finish(yield* call, {
            error: failing({
              _tag: "not_yet",
              ...(at === undefined ? {} : { at }),
              ...(liveRecording === undefined ? {} : { liveRecording }),
            }),
          });
          expect(ended.e._tag).toBe("hold");
          const hold = (ended.e as { readonly hold: Hold }).hold;
          const sent = decodeStrict(ContractHold, holdView(hold));
          if (Result.isFailure(sent)) throw new Error(JSON.stringify(sent.failure));
          // Whether Try now passes it, which a task's view shows.
          return { ...sent.success, tryNow: hold.tryNow };
        });
      expect(yield* held("a")).toMatchObject({
        code: "not_yet_untimed",
        tryNow: false,
        params: { site: "example.org" },
        until: rfc3339((yield* now) + 15 * 60 * S),
      });
      // A time that doesn't parse is no time.
      expect(yield* held("b", "when it's ready")).toMatchObject({
        code: "not_yet_untimed",
        until: rfc3339((yield* now) + 15 * 60 * S),
      });
      expect(yield* held("e", "1970-01-01T00:00:01Z")).toMatchObject({
        code: "not_yet_untimed",
        tryNow: true,
        until: rfc3339((yield* now) + 15 * 60 * S),
      });
      expect(yield* held("c", "2026-11-20T10:00:00Z")).toMatchObject({
        code: "not_yet",
        params: { at: "2026-11-20T10:00:00.000000Z" },
        until: "2026-11-20T10:00:00.000000Z",
      });
      // An ended live stream whose recording the site is still making
      // says so, and a person may try now.
      expect(yield* held("d", undefined, true)).toMatchObject({
        code: "live_processing",
        params: { site: "example.org" },
        until: rfc3339((yield* now) + 15 * 60 * S),
        tryNow: true,
      });
    }),
);

// A site this network may block answers nothing: from its second request
// in a row that got no answer, the step holds `no_answer`, which says a VPN
// or proxy may be needed, until its host's next check, also when offered
// again early; a request the site answered, as a 503,
// stays a backoff, which no VPN helps, and starts the count again.
it.effect(
  "a backoff holds no_answer from the second request in a row that got no answer, until its host's next check and when offered again early, and one the site answered, or a day past the step's last wait, starts the count again",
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
      // Its second in a row holds no_answer again.  A day past its wait,
      // once another step heard from the host, the step's retries are
      // forgotten, and so is its count: its next silence is its first.
      yield* TestClock.adjust("1 hour");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: silent })).toMatchObject(heldAs("no_answer"));
      yield* TestClock.adjust("25 hours");
      expect(yield* probe("b", "https://example.org/b")).toEqual({ _tag: "started" });
      yield* finish(yield* call, { ok: probed("https://example.org/b") });
      yield* TestClock.adjust("5 seconds");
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

// A host that drops every packet takes the check's whole 5 seconds, and its
// name servers more: the queue offers one step at a time, so an offer that
// waited on the check would hold up every other site's downloads.
it.effect(
  "a check of a quiet host holds up no offer however long it takes: a step on another site starts, its own steps wait on that one check, and once it passes the step whose Try now brought it goes out first",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, set, paused, wakes } = yield* setup;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      const quiet = { _tag: "hold", hold: { code: "no_answer" } };
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, { error: silent });
      yield* TestClock.adjust("3 seconds");
      yield* probe("a", "https://example.org/a", { tryAt: 3 * S });
      yield* finish(yield* call, { error: silent });
      yield* TestClock.adjust("3 seconds");
      const check = (set.hostCheck = yield* paused);
      const offer = yield* Effect.forkChild(
        Effect.timeoutOption(probe("a", "https://example.org/a", { tryAt: 6 * S }), "1 second"),
      );
      yield* Deferred.await(check.entered);
      yield* TestClock.adjust("1 second");
      const offered = yield* Fiber.join(offer);
      expect(offered).toMatchObject({ _tag: "Some", value: quiet });
      const held = Option.getOrThrow(offered) as { readonly _tag: string; readonly hold: Hold };
      // Its first Try now got no answer, and this one has none yet.
      expect(held.hold.params).toEqual({ site: "example.org" });
      expect(yield* probe("c", "https://vimeo.com/76979871")).toEqual({ _tag: "started" });
      yield* finish(yield* call, { ok: probed("https://vimeo.com/76979871") });
      // Longer than the wait before the next check.
      yield* TestClock.adjust("15 seconds");
      expect(yield* probe("b", "https://example.org/b")).toMatchObject(quiet);
      expect(set.hostChecks).toBe(1);
      const woken = yield* Effect.forkChild(wakes(held), { startImmediately: true });
      yield* Deferred.succeed(check.go, undefined);
      yield* Fiber.join(woken);
      expect(yield* probe("b", "https://example.org/b")).toMatchObject(quiet);
      expect(yield* probe("a", "https://example.org/a", { tryAt: 6 * S })).toEqual({
        _tag: "started",
      });
    }),
);

// Bug: while one download was let out to try a quiet host, the others waited with
// no time of their own.  The queue then gave the next check's time to a signed-in
// one alone; paused before it, that one left the rest waiting until a restart.
it.effect(
  "a step that waited behind another's try of a quiet host is woken each time the host may be asked again, though the other never comes back",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, set, wakes } = yield* setup;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      for (let i = 0; i < 2; i++) {
        yield* TestClock.adjust("5 seconds");
        yield* probe("a", "https://example.org/a");
        yield* finish(yield* call, { error: silent });
      }
      yield* TestClock.adjust("10 seconds");
      expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      const trial = yield* call;
      yield* TestClock.adjust("3 seconds");
      const behind = yield* probe("b", "https://example.org/b");
      expect((behind as { hold: Hold }).hold.until).toBeUndefined();
      yield* finish(trial, { error: silent });
      const woken = (seconds: number) =>
        Effect.gen(function* () {
          const heard = yield* Effect.forkChild(Effect.timeoutOption(wakes(behind), "1 minute"), {
            startImmediately: true,
          });
          yield* TestClock.adjust(`${seconds} seconds`);
          yield* TestClock.adjust("1 minute");
          return Option.isSome(yield* Fiber.join(heard));
        });
      expect(yield* woken(30)).toBe(true);
      // The check it brings fails, and it is woken for the next as well.
      set.hostAnswers = false;
      yield* probe("b", "https://example.org/b");
      expect(yield* woken(30)).toBe(true);
    }),
);

// As after turning a VPN on while the old network's check still runs.
it.effect(
  "a Try now pressed while a quiet host's check runs has the host checked again as soon as that one fails",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish, set, paused, wakes } = yield* setup;
      for (let i = 0; i < 2; i++) {
        yield* TestClock.adjust("5 seconds");
        yield* probe("a", "https://example.org/a");
        yield* finish(yield* call, { error: failing({ _tag: "backoff", noAnswer: true }) });
      }
      yield* TestClock.adjust("10 seconds");
      set.hostAnswers = false;
      const check = (set.hostCheck = yield* paused);
      yield* probe("a", "https://example.org/a");
      yield* Deferred.await(check.entered);
      yield* TestClock.adjust("1 second");
      const tryAt = 21 * S;
      const held = yield* probe("b", "https://example.org/b", { tryAt });
      const woken = yield* Effect.forkChild(wakes(held), { startImmediately: true });
      yield* Deferred.succeed(check.go, undefined);
      yield* Fiber.join(woken);
      set.hostAnswers = true;
      expect(yield* probe("b", "https://example.org/b", { tryAt })).toEqual({ _tag: "started" });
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

// Bug: a download whose links named a media server that had stopped
// answering went back to it until the links expired.
it.effect(
  "a fetch that gets no answer though its site answers a check is probed again for new links, twice at most until bytes come, and never while the site gives no answer either",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "https://example.org/a";
      const silent = { error: failing({ _tag: "backoff", noAnswer: true }) } as const;
      const quiet = { _tag: "hold", hold: { code: "no_answer" } };
      yield* h.probe("a", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      const next = Effect.gen(function* () {
        yield* TestClock.adjust("1 minute");
        expect(yield* h.fetch("a", "example.org", data)).toEqual({ _tag: "started" });
        return (yield* h.finish(yield* h.call, silent)).e;
      });
      expect(yield* next).toMatchObject({ _tag: "hold", hold: { code: "backoff" } });
      expect(yield* next).toMatchObject(quiet);
      h.set.hostAnswers = false;
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("a", "example.org", data)).toMatchObject(quiet);
      h.set.hostAnswers = true;
      const ends: Array<string> = [];
      for (let i = 0; i < 6; i++) ends.push((yield* next)._tag);
      expect(ends).toEqual(["reprobe", "reprobe", "hold", "hold", "hold", "hold"]);
    }),
);

// A link added while the network was down: its host goes quiet, and once
// the network is back the check of that host still fails on its name, so
// the step must still reach its tool to be told the host doesn't exist.
it.effect(
  "a link to a host that doesn't exist, added while the network was down, fails host_not_found once it is back: its quiet host lets the step out as the trial when the name servers say it is missing",
  () =>
    Effect.gen(function* () {
      let answer: NameAnswer = "no_answer";
      const ask = (name: string): Promise<NameAnswer> =>
        Promise.resolve(
          name === "example.org" ? answer : answer === "no_answer" ? "no_answer" : "found",
        );
      const { set, probe, call, finish, wakes, paused } = yield* setupWith(
        undefined,
        undefined,
        undefined,
        {
          linkHostMissing: (unresolved) => linkHostMissing(unresolved, ask),
        },
      );
      const unresolved = failing({
        _tag: "backoff",
        noAnswer: true,
        unresolved: { host: "example.org" },
      });
      // Offline: two requests in a row get no answer, and the host is quiet.
      set.hostAnswers = false;
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, { error: unresolved });
      yield* TestClock.adjust("5 seconds");
      yield* probe("a", "https://example.org/a");
      expect(yield* finish(yield* call, { error: unresolved })).toMatchObject({
        e: { _tag: "hold", hold: { code: "no_answer" } },
      });
      // Back: the name servers answer, saying no such name; the host's own
      // check still fails on its name.
      answer = "missing";
      yield* TestClock.adjust("10 seconds");
      const check = (set.hostCheck = yield* paused);
      const held = yield* probe("a", "https://example.org/a");
      const woken = yield* Effect.forkChild(wakes(held), { startImmediately: true });
      yield* Deferred.succeed(check.go, undefined);
      yield* Fiber.join(woken);
      expect(yield* probe("a", "https://example.org/a")).toEqual({ _tag: "started" });
      expect(yield* finish(yield* call, { error: unresolved })).toMatchObject({
        e: { _tag: "failed", failure: { code: "host_not_found", params: { site: "example.org" } } },
      });
    }).pipe(Effect.scoped),
);

// A probe's ceilings: what stops a downloader that goes round or hangs.
const backedOff = (task: string) => ({ task, e: { _tag: "hold", hold: { code: "backoff" } } });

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

// A stalled listing, not a slow site: what a person waiting on a look-up is told.
it.effect(
  "a probe silent for 20 seconds beyond its spacing and the waits it announced is quiet since its last report, until it reports again or ends",
  () =>
    Effect.gen(function* () {
      const { sites, probe, call, finish, step, quieted } = yield* setup;
      yield* probe("a", "https://example.org/a");
      const c = yield* call;
      const s = step("a", "probe");
      const quiet = 20_000 + ((yield* c.run.spacing.get) ?? 0);
      yield* TestClock.adjust("5 seconds");
      yield* c.report.notice({ code: "test" });
      const heard = yield* now;
      yield* TestClock.adjust(quiet - 1);
      expect(sites.quietOf(s)).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(sites.quietOf(s)).toEqual({ since: heard, site: "example.org" });
      // Its task is told each time, so its wait is sent again.
      expect(quieted).toEqual(["a"]);
      const wait = 60_000;
      yield* (c.report as ProbeReport).waiting(wait);
      expect(sites.quietOf(s)).toBeUndefined();
      expect(quieted).toEqual(["a", "a"]);
      yield* TestClock.adjust(wait + quiet - 1);
      expect(sites.quietOf(s)).toBeUndefined();
      yield* TestClock.adjust(1);
      expect(sites.quietOf(s)).toBeDefined();
      yield* finish(c, { ok: probed(c.link) });
      expect(sites.quietOf(s)).toBeUndefined();
      expect(quieted).toEqual(["a", "a", "a", "a"]);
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

// A local server taking TCP connections on `port` (any free one when 0),
// as a proxy that is up does, until the test's scope ends.
const listening = (port = 0, answers = (socket: net.Socket): unknown => socket.destroy()) =>
  Effect.acquireRelease(
    Effect.callback<net.Server>((resume) => {
      const server = net.createServer((socket) => void answers(socket));
      server.listen(port, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.callback<void>((resume) => void server.close(() => resume(Effect.void))),
  ).pipe(Effect.map((server) => (server.address() as net.AddressInfo).port));

// Bug: a download that ended with the same error on every try said only that
// Arroxy tries the site again shortly, for as long as it went on.
it.effect(
  "a step that ends with the same error twice in a row says how many times, which tool and its words for the latest, while it goes on trying; another error, a request with no answer or a slow-down starts the count over",
  () =>
    Effect.gen(function* () {
      const { probe, call, finish } = yield* setup;
      // At the fixture site, which spaces nothing.
      const link = "http://fixture.test/item/f";
      const ends = (cls: DownloaderClass, code: string, said: string) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("10 minutes");
          yield* probe("f", link);
          const { e } = yield* finish(yield* call, {
            error: { _tag: "engine_error", code, class: cls, said },
          });
          return (e as { readonly hold: Hold }).hold;
        });
      const passing: DownloaderClass = { _tag: "backoff" };
      const failed = (times: number, said: string) => ({
        code: "failing",
        params: { site: "fixture", tool: "fake", times, said },
      });
      const plain = { code: "backoff", params: { site: "fixture" } };
      expect(yield* ends(passing, "network", "range 1")).toMatchObject(plain);
      expect(yield* ends(passing, "network", "range 2")).toMatchObject(failed(2, "range 2"));
      expect(yield* probe("f", link), "offered again").toMatchObject({
        hold: failed(2, "range 2"),
      });
      expect(yield* ends(passing, "network", "range 3")).toMatchObject(failed(3, "range 3"));
      expect(yield* ends(passing, "unavailable", "503")).toMatchObject(plain);
      expect(yield* ends(passing, "unavailable", "503")).toMatchObject(failed(2, "503"));
      yield* ends({ _tag: "backoff", noAnswer: true }, "network", "timed out");
      expect(yield* ends(passing, "unavailable", "503")).toMatchObject(plain);
      yield* ends({ _tag: "cooldown", on: "site", after: 60_000 }, "rate_limited", "429");
      expect(yield* ends(passing, "unavailable", "503")).toMatchObject(plain);
    }).pipe(Effect.scoped),
);

// Downloads at the fixture site, which spaces nothing, each offered when its
// hold's time comes or one of its keys wakes, as the Dispatcher does, the
// rest held on the same keys left once one gets that hold again: `works`
// says whether a try gets through at a time (s).  Answers each one's failure,
// and when each tried.
const goingOn = (
  works: (id: string, at: number) => boolean,
  adds: ReadonlyArray<readonly [id: string, at: number]>,
  until: number,
  x: { readonly after?: GiveUpAfter; readonly restartAt?: number } = {},
) =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.set.giveUpAfter = x.after ?? "day";
    const from = yield* Clock.currentTimeMillis;
    const nowS = Effect.map(Clock.currentTimeMillis, (ms) => (ms - from) / 1000);
    const waiting = new Map<string, { at?: number; keys: ReadonlyArray<string> }>(
      adds.map(([id, at]) => [id, { at, keys: [] }]),
    );
    h.line.heldOn = (key) =>
      adds.flatMap(([id]) =>
        waiting.get(id)?.keys.includes(key) === true
          ? [{ task: id, epoch: 1, kind: "probe" as const }]
          : [],
      );
    h.line.reoffer = (step) => {
      waiting.get(step.task)!.at = 0;
    };
    const failures = new Map<string, unknown>();
    const holds = new Map<string, string>();
    const tries: Array<readonly [id: string, at: number]> = [];
    let restarted = x.restartAt === undefined;
    let woken = 0;
    for (;;) {
      const at = yield* nowS;
      if (!restarted && at >= x.restartAt!) {
        restarted = true;
        yield* h.restart;
        for (const w of waiting.values()) w.at ??= at;
      }
      const keys = h.keys.slice(woken);
      woken = h.keys.length;
      for (const w of waiting.values()) if (w.keys.some((k) => keys.includes(k))) w.at = at;
      const [next] = [...waiting]
        .filter(([, w]) => w.at !== undefined)
        .toSorted((a, b) => a[1].at! - b[1].at!);
      if (waiting.size === 0 || (next?.[1].at ?? at) > until)
        return { ...h, failures, holds, tries, waiting };
      // Only a key wakes any of them, which time may bring.
      if (next === undefined) {
        yield* TestClock.adjust("30 seconds");
        continue;
      }
      const [id, w] = next;
      if (w.at! > at) {
        // Half a minute at most: a key may wake one before then.
        yield* TestClock.adjust(Math.min(Math.ceil((w.at! - at) * 1000), 30_000));
        continue;
      }
      const link = `http://fixture.test/item/${id}`;
      const offered = yield* h.probe(id, link);
      const e =
        offered._tag === "started"
          ? (yield* Effect.gen(function* () {
              tries.push([id, at]);
              return yield* h.finish(
                yield* h.call,
                works(id, at)
                  ? { ok: probed(link) }
                  : {
                      error: {
                        _tag: "engine_error",
                        code: "unknown",
                        class: { _tag: "backoff" },
                        said: "broken",
                      },
                    },
              );
            })).e
          : offered;
      waiting.delete(id);
      if (e._tag === "failed") failures.set(id, (e as { failure: unknown }).failure);
      if (e._tag !== "hold") continue;
      const { hold } = e as { readonly hold: Hold };
      holds.set(id, hold.code);
      if (hold.spends === true)
        for (const x of waiting.values())
          if (x.keys.length > 0 && String(x.keys) === String(hold.keys)) delete x.at;
      waiting.set(id, {
        ...(hold.until === undefined ? {} : { at: hold.until / S - from / 1000 }),
        keys: hold.keys,
      });
    }
  });
const minutes = (n: number) => n * 60;

// The person's own line or drive, bad for a quarter of an hour, gives every
// download the tool's general error, but lets none through meanwhile.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([0, 1, 6, 36, 61, 156, 400, 756])(
  "a line that is bad for a quarter of an hour, from second %s on, ends no download while others come in and get through",
  (from) =>
    Effect.gen(function* () {
      const adds = Array.from({ length: 40 }, (_, i) => [`t${i}`, minutes(i)] as const);
      for (const long of [13, 15]) {
        const bad = (at: number) => at >= from && at < from + minutes(long);
        const { failures, waiting } = yield* goingOn((_, at) => !bad(at), adds, minutes(120));
        expect([long, [...failures]]).toEqual([long, []]);
        expect(waiting.size).toBe(0);
      }
    }),
);

it.effect(
  "a download that fails the same way five times ends with the tool's words once others at its site got through since the time before, across a restart too, and never where the user keeps trying",
  () =>
    Effect.gen(function* () {
      const adds = [
        ["bad", 0] as const,
        ...Array.from({ length: 20 }, (_, k) => [`t${k}`, minutes(k)] as const),
      ];
      const works = (id: string) => id !== "bad";
      const failure = {
        code: "kept_failing",
        params: { site: "fixture", tool: "fake", times: 5, others: true, said: "broken" },
      };
      const got = yield* goingOn(works, adds, minutes(60), { restartAt: 300 });
      expect([...got.failures]).toMatchObject([["bad", failure]]);
      expect(got.tries.filter(([id]) => id === "bad").map(([, at]) => at)).toEqual([
        0, 5, 35, 155, 755,
      ]);
      const kept = yield* goingOn(works, adds, minutes(60 * 24 * 9), { after: "never" });
      expect([...kept.failures]).toEqual([]);
      expect(kept.holds.get("bad")).toBe("failing");
    }),
);

it.effect(
  "entries of one list that fail once each, others getting through between them, all try again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (let i = 0; i < 12; i++) {
        const link = `http://fixture.test/item/e${i}`;
        yield* TestClock.adjust("1 minute");
        expect(yield* h.probe("list", link, { on: `e${i}` })).toEqual({ _tag: "started" });
        const { e } = yield* h.finish(
          yield* h.call,
          i % 2 === 0 ? { error: failing({ _tag: "backoff" }) } : { ok: probed(link) },
        );
        expect(e).toMatchObject(
          i % 2 === 0 ? { _tag: "hold", hold: { code: "backoff" } } : { _tag: "done" },
        );
      }
    }),
);

it.effect(
  "where nothing at a site gets through, hundreds of downloads are let in one by one, less and less often, and only those that tried for a day end; the first that gets through lets all go",
  () =>
    Effect.gen(function* () {
      const adds = Array.from({ length: 200 }, (_, i) => [`t${i}`, i / 10] as const);
      const back = minutes(60 * 30);
      const works = (_: string, at: number) => at >= back;
      const { failures, tries, waiting } = yield* goingOn(works, adds, back + minutes(70));
      const ended = [...failures.values()];
      expect(ended).toEqual(
        ended.map(() => ({
          code: "kept_failing",
          params: { site: "fixture", tool: "fake", times: 30, others: false, said: "broken" },
        })),
      );
      expect(ended.length).toBeGreaterThanOrEqual(3);
      const down = tries.filter(([, at]) => at < back);
      // The rest never tried while it was down, and all of them went after.
      expect(new Set(down.map(([id]) => id)).size).toBeLessThan(80);
      expect(down.length).toBeLessThan(2000);
      expect(waiting.size).toBe(0);
    }),
);

it.effect(
  "forty dead downloads ahead of good ones hold those up for minutes, however long they are tried for, one paused in its turn included",
  () =>
    Effect.gen(function* () {
      const dead = Array.from({ length: 40 }, (_, i) => [`d${i}`, 0] as const);
      const good = Array.from({ length: 30 }, (_, i) => [`g${i}`, 50 + i] as const);
      const works = (id: string) => id.startsWith("g");
      const { tries, failures, waiting } = yield* goingOn(works, [...dead, ...good], minutes(60), {
        after: "never",
      });
      expect(tries.filter(([id, at]) => works(id) && at > minutes(25))).toEqual([]);
      expect([...waiting.keys()].toSorted()).toEqual(dead.map(([id]) => id).toSorted());
      expect(failures.size).toBe(0);
      // One paused in its turn leaves the next its own.
      const h = yield* setup;
      const probe = (id: string) => h.probe(id, `http://fixture.test/item/${id}`);
      for (const [id] of dead.slice(0, 3)) {
        yield* probe(id);
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      }
      expect(yield* probe("g0")).toMatchObject({ hold: { code: "site_failing", tryNow: true } });
      yield* TestClock.adjust("2 minutes");
      expect(yield* probe("g0")).toEqual({ _tag: "started" });
      yield* h.sites.stop(h.step("g0", "probe"));
      expect(yield* probe("g1")).toMatchObject({ hold: { code: "site_failing" } });
      yield* TestClock.adjust("10 minutes");
      expect(yield* probe("g1")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a file that breaks off at the same place every time ends too, a restart between, and names the version of the downloader that kept failing",
  () =>
    Effect.gen(function* () {
      const calls = yield* Queue.unbounded<Call>();
      const h = yield* setupWith(
        undefined,
        [{ ...fake(calls), id: "yt-dlp", tools: { probe: ["yt-dlp"], fetch: ["yt-dlp"] } }],
        undefined,
        {
          ensureTool: (tool) =>
            Effect.succeed({
              _tag: "ready",
              ref: { tool, version: "7", dir: "/tools", files: {} },
            }),
        },
      );
      const link = "http://fixture.test/item/f";
      yield* h.probe("f", link);
      const { e } = yield* h.finish(yield* Queue.take(calls), { ok: probed(link) });
      const data = (e as { value: Probed }).value.fetchData;
      const ends: Array<unknown> = [];
      for (let i = 0; i < 5; i++) {
        yield* TestClock.adjust("1 hour");
        yield* h.fetch("other", "fixture", data);
        yield* h.finish(yield* Queue.take(calls), { ok: [] });
        if (i === 2) yield* h.restart;
        yield* h.fetch("f", "fixture", data);
        const c = yield* Queue.take(calls);
        yield* c.report.progress({ unit: "bytes", done: 5, total: 10 });
        const end = yield* h.finish(c, { error: failing({ _tag: "backoff" }) });
        ends.push(end.e);
      }
      expect(ends.at(-1)).toMatchObject({
        failure: { code: "kept_failing", params: { tool: "yt-dlp", version: "7", others: true } },
      });
    }),
);

// A newer version set up meanwhile deletes the older once nothing holds it.
it.effect(
  "a look-up and a download hold the version of the downloader they run until they end",
  () =>
    Effect.gen(function* () {
      const calls = yield* Queue.unbounded<Call>();
      const inUse: Array<string> = [];
      const h = yield* setupWith(
        undefined,
        [{ ...fake(calls), id: "yt-dlp", tools: { probe: ["yt-dlp"], fetch: ["yt-dlp"] } }],
        undefined,
        {
          ensureTool: (tool) =>
            Effect.succeed({
              _tag: "ready",
              ref: { tool, version: "7", dir: "/tools", files: {} },
            }),
          inUse: (refs) =>
            Effect.acquireRelease(
              Effect.sync(() => void inUse.push(...refs.map((r) => `${r.tool} ${r.version}`))),
              () => Effect.sync(() => void inUse.splice(0)),
            ),
        },
      );
      const link = "http://fixture.test/item/f";
      yield* h.probe("f", link);
      const probing = yield* Queue.take(calls);
      expect(inUse).toEqual(["yt-dlp 7"]);
      const { e } = yield* h.finish(probing, { ok: probed(link) });
      expect(inUse).toEqual([]);
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("f", "fixture", (e as { value: Probed }).value.fetchData);
      const fetching = yield* Queue.take(calls);
      expect(inUse).toEqual(["yt-dlp 7"]);
      yield* h.finish(fetching, { ok: [] });
      expect(inUse).toEqual([]);
    }),
);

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
      expect(held).toMatchObject({ e: { _tag: "hold", hold: { code: "failing", until: 40 * S } } });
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

// Bug: while a proxy was away, each of its checks offered every download that
// waited on it: seconds of work every half minute with thousands.
it.effect(
  "each check of a proxy that is away has the queue offer a few of the downloads that wait on it, not all, a song's words are given up on in time though another waits longer ahead of them, and they go on once one finds it back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const port = yield* Effect.scoped(listening());
      h.set.route = { _tag: "proxy", url: `http://127.0.0.1:${port}` };
      let offers = 0;
      const went = new Set<string>();
      const queue = yield* makeDispatcher(({ task, kind }) =>
        Effect.gen(function* () {
          offers++;
          if (kind === "fetch")
            return yield* h.sites.lyrics(
              h.step(task, "fetch"),
              "fixture",
              Effect.succeed(aSong),
              task === "patient",
              h.onEnd(task),
            );
          const r = yield* h.probe(task, `http://fixture.test/item/${task}`);
          if (r._tag === "started") went.add(task);
          return r;
        }),
      );
      const waiting = Array.from({ length: 40 }, (_, i) => `${i}`);
      for (const [order, task] of waiting.entries())
        yield* queue.ready({ task, kind: "probe", epoch: 1 }, { turn: "a", lane: "turn", order });
      // What woke since, then the pass it brings.
      const passed = Effect.gen(function* () {
        for (const key of h.keys.splice(0)) yield* queue.wake(key);
        yield* queue.caughtUp([], "1 minute");
      });
      yield* passed;
      const first = went.size;
      for (let n = 0; n < first; n++)
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      yield* passed;
      for (const [n, task] of ["patient", "words"].entries())
        yield* queue.ready(
          { task, kind: "fetch", epoch: 1 },
          { turn: "a", lane: "turn", order: waiting.length + n },
        );
      yield* passed;
      for (let check = 1; check <= 3; check++) {
        const before = offers;
        yield* TestClock.adjust("30 seconds");
        // By itself, whatever else goes on.
        const { keys } = queue.lastHold({ task: "39", kind: "probe", epoch: 1 })!;
        expect(keys.some((k) => h.keys.includes(k))).toBe(true);
        yield* passed;
        expect(offers - before).toBeLessThan(10);
        for (const task of ["30", "39"])
          expect(queue.lastHold({ task, kind: "probe", epoch: 1 })?.until).toBe(
            (check + 1) * 30 * S,
          );
      }
      expect(went.size).toBe(first);
      yield* TestClock.adjust("30 seconds");
      yield* passed;
      expect(yield* h.end).toMatchObject({ task: "words", e: { _tag: "done" } });
      yield* queue.withdraw({ task: "patient", kind: "fetch", epoch: 1 });
      yield* listening(port);
      yield* TestClock.adjust("30 seconds");
      yield* passed;
      for (let n = first; n < waiting.length; n++) {
        yield* h.finish(yield* h.call, { ok: probed("http://fixture.test/item/x") });
        yield* passed;
      }
      expect(went.size).toBe(waiting.length);
    }).pipe(Effect.scoped),
);

// Bug: with the computer offline, each check of a site offered every download
// that waited on it, every ten seconds, which kept the processor busy with
// thousands.
it.effect(
  "each check of a site that doesn't answer has the queue offer a few of the downloads that wait on it, not all, even while others hold every slot, nor does the one that then tries for them, and they go on once it gets through",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 1 } });
      yield* h.otherSites({ pause: 1000 });
      h.set.hostAnswers = false;
      for (let n = 0; n < 2; n++) {
        yield* h.probe("first", "https://example.org/first");
        yield* h.finish(yield* h.call, {
          error: failing({ _tag: "backoff", noAnswer: true }),
        });
        yield* TestClock.adjust("5 seconds");
      }
      let offers = 0;
      const went = new Set<string>();
      const queue = yield* makeDispatcher(({ task }) =>
        Effect.gen(function* () {
          offers++;
          const r = yield* h.probe(task, `https://example.org/${task}`);
          if (r._tag === "started") went.add(task);
          return r;
        }),
      );
      const probe = (task: string) => ({ task, kind: "probe", epoch: 1 }) as const;
      const waiting = Array.from({ length: 40 }, (_, i) => `${i}`);
      for (const [order, task] of waiting.entries())
        yield* queue.ready(probe(task), { turn: "a", lane: "turn", order });
      // What woke since, and each pass that brings, until nothing wakes.
      const passed = Effect.gen(function* () {
        yield* queue.caughtUp([], "1 minute");
        while (h.keys.length > 0) {
          for (const key of h.keys.splice(0)) yield* queue.wake(key);
          yield* queue.caughtUp([], "1 minute");
        }
      });
      yield* passed;
      const other = yield* fillLookUps(h);
      for (let check = 0; check < 4; check++) {
        const before = offers;
        yield* TestClock.adjust("10 seconds");
        // By itself, whatever else goes on.
        const { keys } = queue.lastHold(probe("39"))!;
        expect(keys.some((k) => h.keys.includes(k))).toBe(true);
        yield* passed;
        expect(offers - before).toBeLessThan(10);
        expect(queue.lastHold(probe("39"))).toMatchObject({ code: "no_answer" });
        expect(queue.lastHold(probe("39"))?.until).toBeGreaterThan(yield* now);
      }
      expect(went.size).toBe(0);
      yield* h.finish(other, { ok: probed("https://vimeo.com/76979871") });
      h.set.hostAnswers = true;
      const before = offers;
      yield* TestClock.adjust("10 seconds");
      yield* passed;
      expect([...went]).toEqual(["0"]);
      expect(offers - before).toBeLessThan(10);
      expect(queue.lastHold(probe("39"))).toMatchObject({ code: "no_answer" });
      expect(queue.lastHold(probe("39"))?.until).toBeUndefined();
      for (let n = 1; n < waiting.length; n++) {
        yield* h.finish(yield* h.call, { ok: probed("https://example.org/x") });
        yield* TestClock.adjust("1 second");
        yield* passed;
      }
      expect(went.size).toBe(waiting.length);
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
      expect((held.e as { hold: Hold }).hold.params).toEqual({
        route: "http_proxy",
        ...(computer ? {} : { known: true, address: `127.0.0.1:${port}` }),
      });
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

// Bug: a wrong password at the proxy read as no answer from the site.  `lets`
// is whether the proxy takes the account now, else its own word for a refusal.
const proxies: ReadonlyArray<
  readonly [string, string, (s: net.Socket, lets: () => boolean) => void]
> = [
  [
    "an HTTP proxy",
    "http",
    (s, lets) =>
      s.once("data", (asked) => {
        const right = String(asked).includes(Buffer.from("me:pw").toString("base64"));
        s.end(`HTTP/1.1 ${right && lets() ? "502 Bad Gateway" : "407 Sign in"}\r\n\r\n`);
      }),
  ],
  [
    "a SOCKS5 proxy that wants another way to sign in",
    "socks5",
    (s, lets) => s.once("data", () => s.write(Uint8Array.of(5, lets() ? 0 : 255))),
  ],
  [
    "a SOCKS5 proxy",
    "socks5",
    (s, lets) =>
      s.once("data", () => {
        s.write(Uint8Array.of(5, 2));
        s.once("data", (sent) => {
          const right = Buffer.of(1, 2, ...Buffer.from("me"), 2, ...Buffer.from("pw")).equals(sent);
          s.write(Uint8Array.of(1, right && lets() ? 0 : 1));
        });
      }),
  ],
];
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(proxies)(
  "%s that refuses the name and password holds every step on it, saying so without them, and is asked again only an hour on or at a Try now",
  ([, scheme, answers]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      let lets = false;
      let asked = 0;
      const port = yield* listening(0, (s) => {
        asked += 1;
        answers(s, () => lets);
      });
      h.set.route = { _tag: "proxy", url: `${scheme}://me:pw@127.0.0.1:${port}` };
      const probe = (id: string, tryAt?: number) =>
        h.probe(id, `http://fixture.test/item/${id}`, tryAt === undefined ? {} : { tryAt });
      yield* probe("a");
      const held = yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      const refused = (until: number) => ({
        _tag: "hold",
        hold: {
          code: "proxy_refused",
          params: { address: `127.0.0.1:${port}`, account: true, computer: false },
          until,
          tryNow: true,
        },
      });
      expect(held.e).toMatchObject(refused(3600 * S));
      // Its keys, which name the route, never leave the core.
      expect(JSON.stringify((held.e as { hold: Hold }).hold.params)).not.toContain("pw");
      yield* TestClock.adjust("59 minutes");
      expect(yield* probe("b")).toMatchObject(refused(3600 * S));
      expect(asked).toBe(1);
      // One press over many downloads asks it once.
      const pressed = 59 * 60 * S + 1;
      yield* TestClock.adjust("1 second");
      for (const id of ["a", "b"])
        expect(yield* probe(id, pressed)).toMatchObject(refused((59 * 60 + 1 + 3600) * S));
      expect(asked).toBe(2);
      lets = true;
      yield* TestClock.adjust("1 hour");
      expect(yield* probe("a")).toEqual({ _tag: "started" });
    }).pipe(Effect.scoped),
);

it.effect(
  "a step on a proxy Arroxy can't use waits, saying why and never the proxy's password, until another route is set",
  () =>
    Effect.gen(function* () {
      const { set, sites, keys, probe } = yield* setup;
      set.route = { _tag: "proxy", url: "socks4://u:pw@127.0.0.1:1080" };
      const held = yield* probe("a", "http://fixture.test/item/a");
      expect(held).toMatchObject({
        _tag: "hold",
        hold: { code: "proxy_unusable", params: { route: "socks_proxy", why: "socks4" } },
      });
      expect(JSON.stringify(held)).not.toContain("pw");
      set.route = { _tag: "direct" };
      yield* sites.routeChanged;
      // The change wakes the step.
      expect(held._tag === "hold" && held.hold.keys.some((k) => keys.includes(k))).toBe(true);
      expect(yield* probe("a", "http://fixture.test/item/a")).toEqual({ _tag: "started" });
    }).pipe(Effect.scoped),
);

// gallery-dl looks the names of a `socks5://` proxy up on this computer's
// own network, which tells it the sites the person reads.
it.each([
  "socks5://me:pw@127.0.0.1:1080",
  "SOCKS5H://me:pw@127.0.0.1:1080",
  "socks://me:pw@127.0.0.1:1080",
])(
  "a SOCKS5 proxy given as %s goes to the downloaders in the form that has the proxy look names up",
  (url) => {
    expect(toolsRoute({ _tag: "proxy", url })).toEqual({
      _tag: "proxy",
      url: "socks5h://me:pw@127.0.0.1:1080",
    });
  },
);

// Bug: only the Dispatcher kept a backoff, so a step offered again before
// its time, by anything that didn't bring the hold back, went out at once.
it.effect(
  "a backoff holds its step whenever it is offered, Start now included, but for a Try now newer than it, and the backoff a try the site turned back starts names that try",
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
      expect(
        ((yield* probe("f", link)) as { readonly hold: Hold }).hold.params,
        "no try yet",
      ).toEqual({ site: "fixture" });
      expect(yield* probe("f", link, { tryAt: 1 * S })).toEqual({ _tag: "started" });
      // The try gets an error: the backoff it starts says so, each time it is offered.
      const tried = { site: "fixture", tried: [{ identity: "anonymous", answer: "server_error" }] };
      expect(yield* finish(yield* call, { error: failing({ _tag: "backoff" }) })).toMatchObject({
        e: { hold: { code: "failing", params: tried } },
      });
      expect(yield* probe("f", link)).toMatchObject({ hold: { params: tried } });
      // A try that gets no answer says that.
      yield* TestClock.adjust("1 second");
      expect(yield* probe("f", link, { tryAt: 3 * S })).toEqual({ _tag: "started" });
      expect(
        yield* finish(yield* call, { error: failing({ _tag: "backoff", noAnswer: true }) }),
      ).toMatchObject({
        e: {
          hold: {
            code: "backoff",
            params: { tried: [{ identity: "anonymous", answer: "no_answer" }] },
          },
        },
      });
      // A try stopped on this computer, its tool gone, names no answer of the site's.
      yield* TestClock.adjust("1 second");
      expect(yield* probe("f", link, { tryAt: 4 * S })).toEqual({ _tag: "started" });
      const local = yield* finish(yield* call, {
        error: { _tag: "spawn_error", reason: "missing yt-dlp" } as DownloaderError,
      });
      expect((local.e as { readonly hold: Hold }).hold.params).toEqual({ site: "fixture" });
    }),
);

// Bug: it failed with the system's code beside the file's path, and nothing
// said that Windows had refused the tool.
it.effect("a look-up whose tool the system refuses to start fails at once, naming the tool", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.probe("p", "http://fixture.test/item/p");
    const refused = {
      _tag: "spawn_error",
      tool: "yt-dlp",
      reason: "yt-dlp.exe won't run (UNKNOWN)",
      refused: true,
    } as DownloaderError;
    expect(yield* h.finish(yield* h.call, { error: refused })).toMatchObject({
      e: { _tag: "failed", failure: { code: "tool_refused", params: { tool: "yt-dlp" } } },
    });
  }),
);

const DAY_MS = 24 * 60 * 60 * 1000;

// Bug: Try now compared its stamp, which never goes back, with a hold's
// wall-clock start, so once the clock stepped back a failed trial's new
// hold looked older than the Try now it had just spent.
it.effect("a Try now made before the clock stepped back passes no hold begun since", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // At the fixture site, which spaces nothing: a cooldown on its subtitles,
    // and a probe's backoff, which it doesn't cover.
    yield* TestClock.setTime(DAY_MS);
    yield* h.probe("p", "http://fixture.test/item/p");
    const ok = yield* h.finish(yield* h.call, { ok: probed("http://fixture.test/item/p") });
    const data = (ok.e as { value: Probed }).value.fetchData;
    yield* h.fetch("g", "fixture", data, { request: "subtitles" });
    const limited = failing({ _tag: "cooldown", on: { request: "subtitles" }, after: 600_000 });
    yield* h.finish(yield* h.call, { error: limited });
    yield* h.probe("f", "http://fixture.test/item/f");
    yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    // Try now, a second after both began.
    yield* TestClock.adjust("1 second");
    const tried = yield* h.stamp;
    yield* TestClock.setTime(60_000);
    // Each trial goes out, and fails again.
    expect(yield* h.fetch("g", "fixture", data, { request: "subtitles", tryAt: tried })).toEqual({
      _tag: "started",
    });
    yield* h.finish(yield* h.call, { error: limited });
    expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: tried })).toEqual({
      _tag: "started",
    });
    yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    expect(
      yield* h.fetch("g", "fixture", data, { request: "subtitles", tryAt: tried }),
    ).toMatchObject({
      _tag: "hold",
      hold: { code: "cooldown" },
    });
    expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: tried })).toMatchObject({
      _tag: "hold",
      hold: { code: "failing" },
    });
    // A Try now made since passes each again.
    const again = yield* h.stamp;
    expect(yield* h.fetch("g", "fixture", data, { request: "subtitles", tryAt: again })).toEqual({
      _tag: "started",
    });
    expect(yield* h.probe("f", "http://fixture.test/item/f", { tryAt: again })).toEqual({
      _tag: "started",
    });
  }),
);

// Bug: each lasted as long as the clock had been wrong, a day here, on a
// network and an account that were fine.
it.effect(
  "a quiet host, an account's full hour and a spent allowance from while the clock ran a day ahead last only their own length once it is set right",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* TestClock.setTime(DAY_MS);
      h.set.hostAnswers = false;
      const silent = failing({ _tag: "backoff", noAnswer: true });
      const page = "http://fixture.test/item/q";
      yield* h.probe("q", page);
      yield* h.finish(yield* h.call, { error: silent });
      yield* TestClock.adjust("5 seconds");
      yield* h.probe("q", page);
      expect(yield* h.finish(yield* h.call, { error: silent })).toMatchObject({
        e: { hold: { code: "no_answer" } },
      });
      h.set.hostAnswers = true;
      const spent = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      yield* h.probe("s", spent);
      const allowance = failing({ _tag: "downloader", why: "allowance" });
      yield* h.finish(yield* h.call, { error: allowance });
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* fillHour(h.sql, "example.org", DAY_MS * 1000);
      yield* h.restart;
      const mine = "https://example.org/m";
      expect(yield* h.probe("m", mine)).toMatchObject({ hold: { code: "pacing" } });
      yield* TestClock.setTime(60_000);
      h.signInSettings.use = "needed";
      expect(yield* h.probe("q", page)).toEqual({ _tag: "started" });
      expect(yield* h.probe("s", spent)).toMatchObject({
        hold: { code: "allowance", until: 16 * 60 * S },
      });
      // Kept so across a restart.
      yield* TestClock.adjust("20 minutes");
      yield* h.restart;
      yield* TestClock.adjust("10 seconds");
      expect(yield* h.probe("s", spent)).toEqual({ _tag: "started" });
      h.signInSettings.use = "always";
      yield* h.probe("m", mine);
      yield* TestClock.adjust("1 minute");
      // An hour from when the restarted core first counted them.
      const full = (yield* h.probe("m", mine)) as { readonly hold: Hold };
      expect(full).toMatchObject({ hold: { code: "pacing" } });
      expect(full.hold.until).toBeGreaterThan(81 * 60 * S);
      expect(full.hold.until).toBeLessThanOrEqual(82 * 60 * S);
    }),
);

it.effect(
  "an account's full hour stands while the clock falls behind and is set right in steps, to the end it had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* TestClock.setTime(DAY_MS);
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* fillHour(h.sql, "example.org", DAY_MS * 1000);
      yield* h.restart;
      const right = yield* Clock.clockWith(Effect.succeed);
      const behind = (hours: number) =>
        h
          .probe("m", "https://example.org/m")
          .pipe(Effect.provideService(Clock.Clock, shiftedClock(right, -hours * 3_600_000)));
      for (const hours of [3, 3, 1, 0]) {
        yield* TestClock.adjust("1 minute");
        expect(yield* behind(hours)).toMatchObject({ hold: { code: "pacing" } });
      }
      yield* TestClock.adjust("1 minute");
      expect(yield* behind(0)).toMatchObject({
        hold: { code: "pacing", until: DAY_MS * 1000 + 3_600_000_001 },
      });
    }),
);

// Bug: as the waits before it, in the turn a site's pictures and pages wait for.
it.effect("a site's next picture doesn't wait out a clock that ran ahead and was set right", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* TestClock.setTime(DAY_MS);
    for (const id of ["one", "two"])
      yield* probedWithPictures(h, id, fixtureSite.link(id), [
        { id: "t", width: 480, url: `http://fixture.test/${id}.jpg` },
      ]);
    const get = (id: string) => h.sites.thumbnail({ site: "fixture", id });
    yield* get("one");
    yield* TestClock.setTime(60_000);
    const two = yield* Effect.forkScoped(get("two"));
    yield* TestClock.adjust("1 minute");
    expect(yield* Fiber.join(two)).toHaveProperty("_tag");
  }).pipe(Effect.scoped),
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
        // Another gets through, so none waits for one that does.
        const other = `${task}-other`;
        yield* h.probe(other, item(other));
        yield* h.finish(yield* h.call, { ok: probed(item(other)) });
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
      yield* TestClock.adjust("8 days");
      yield* h.probe("e", item("e"));
      const { e } = yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      expect(waitOf(e)).toBe(firstWait);
      yield* h.probe("f", item("f"));
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      expect(yield* kept).toEqual(["e", "f"]);
    }),
);

// Bug: each look-up that started with the disk of Arroxy's database full
// kept its slot, and after two no link was looked up until a restart.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["look-ups", false, "PRAGMA query_only = 1", "PRAGMA query_only = 0"],
  // With room left for their stamps alone.
  [
    "signed-in look-ups",
    true,
    `CREATE TEMP TRIGGER full BEFORE INSERT ON sites_starts
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    "DROP TRIGGER full",
  ],
] as const)(
  "%s that started while Arroxy's own disk was full leave their slots to later ones",
  ([, signedIn, fill, empty]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      if (signedIn) yield* signedInAt(h, "example.org");
      const link = (task: string) => `https://example.org/${task}`;
      yield* h.sql.unsafe(fill);
      for (const task of ["a", "b", "c"]) {
        const r = yield* Effect.exit(h.probe(task, link(task)));
        if (Exit.isSuccess(r) && r.value._tag === "started")
          yield* h.finish(yield* h.call, { ok: probed(link(task)) });
        yield* TestClock.adjust("10 minutes");
      }
      yield* h.sql.unsafe(empty);
      expect(yield* h.probe("d", link("d"))).toEqual({ _tag: "started" });
    }),
);

// Bug: with the disk that holds Arroxy's database full, a fetch that ended
// in an error, or well after a retry, was never told of, and its download
// stood still until a restart.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a fetch that meets an error waits for its next try", "fetch", "error", "hold"],
  ["a fetch that ends well after a retry is done", "fetch", "ok", "done"],
  ["a look-up that ends well after a retry is done", "probe", "ok", "done"],
  ["a fetch its site tells to come back later waits as long", "fetch", "later", "hold"],
] as const)("while Arroxy's own disk is full, %s", ([, kind, how, told]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const link = "http://fixture.test/item/a";
    const read = yield* Effect.andThen(
      h.probe("p", link),
      Effect.flatMap(h.call, (c) => h.finish(c, { ok: probed(link) })),
    );
    const data = (read.e as { value: Probed }).value.fetchData;
    // A look-up's picture is written as it ends too.
    const p = probed(link);
    if (p._tag !== "probed") throw new Error("not an item's probe");
    const thumbnails = [{ url: "http://fixture.test/a.jpg" }];
    const seen = { ...p, probed: { ...p.probed, offer: { ...p.probed.offer, thumbnails } } };
    const start =
      kind === "fetch" ? h.fetch("a", "fixture", data) : h.probe("a", "http://fixture.test/item/b");
    const error = failing(
      how === "later" ? { _tag: "cooldown", on: "site", after: 600_000 } : { _tag: "backoff" },
    );
    if (how === "ok") {
      yield* start;
      yield* h.finish(yield* h.call, { error });
      yield* TestClock.adjust("5 seconds");
    }
    yield* start;
    const c = yield* h.call;
    yield* h.sql`PRAGMA query_only = 1`;
    const { e } = yield* h.finish(
      c,
      how !== "ok" ? { error } : { ok: kind === "fetch" ? [] : seen },
    );
    expect(e._tag).toBe(told);
    if (how !== "later") return;
    expect(e).toMatchObject({ hold: { code: "cooldown", until: 600 * S } });
    // The site's other steps wait on it too.
    expect(yield* h.fetch("b", "fixture", data)).toMatchObject({ _tag: "hold" });
  }),
);

// What dies while a step's error is worked out is the core's fault, which
// its download then says, never a step no one hears of.
it.effect("a step whose error the core dies working out fails as the core's", () =>
  Effect.gen(function* () {
    const h = yield* setupWith(undefined, undefined, undefined, {
      linkHostMissing: () => Effect.die(new Error("the core's bug")),
    });
    yield* h.probe("a", "https://example.org/a");
    const error = failing({ _tag: "backoff", unresolved: { host: "example.org" } });
    expect(yield* h.finish(yield* h.call, { error })).toMatchObject({
      e: { _tag: "failed", failure: { code: "engine_error", params: { engine: "arroxy" } } },
    });
  }),
);

// A fetch whose data the site calls stale asks for one fresh probe; a
// second at once would only ask again, so it backs off first.
// Bug: it then went on with the refused links until they expired.
it.effect(
  "a fetch whose links the site refuses is probed again once, then once after each wait, across a restart too, until bytes come, which start its retries over",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // At the fixture site, which spaces nothing.
      const link = "http://fixture.test/item/f";
      yield* h.probe("p", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      const stale = failing({ _tag: "reprobe" });
      // Backoffs for other errors don't pay for one look-up after another.
      for (const wait of ["5 seconds", "30 seconds", "2 minutes"] as const) {
        yield* h.fetch("g", "fixture", data);
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
        yield* TestClock.adjust(wait);
      }
      const ends: Array<string> = [];
      for (let i = 0; i < 2; i++) {
        yield* h.fetch("g", "fixture", data);
        ends.push((yield* h.finish(yield* h.call, { error: stale })).e._tag);
      }
      expect(ends).toEqual(["reprobe", "hold"]);
      yield* h.sites.taskEnded("g");
      const from = 155 * S;
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "reprobe" },
      });
      yield* h.restart;
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "hold", hold: { code: "backoff", until: from + 5 * S } },
      });
      yield* TestClock.adjust("5 seconds");
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "reprobe" },
      });
      yield* h.fetch("f", "fixture", data);
      expect(yield* h.finish(yield* h.call, { error: stale })).toMatchObject({
        e: { _tag: "hold", hold: { code: "failing", until: from + 35 * S } },
      });
      yield* TestClock.adjust("30 seconds");
      yield* h.fetch("f", "fixture", data);
      const second = (yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) }))
        .e as { readonly hold: Hold };
      const wait = (hold: Hold) => hold.until! - hold.since;
      // Bytes come: the site answers, and though the step is paused before
      // it meets another error, its next backoff and next reprobe are its
      // first again.
      yield* TestClock.adjust("2 minutes");
      yield* h.fetch("f", "fixture", data);
      const c = yield* h.call;
      yield* c.report.progress({ done: 10, total: 100, unit: "bytes" });
      yield* h.sites.stop(h.step("f", "fetch"));
      yield* h.fetch("f", "fixture", data);
      const first = (yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) })).e as {
        readonly hold: Hold;
      };
      expect(wait(first.hold)).toBeLessThan(wait(second.hold));
      // So do bytes past those in the attempt that then meets the error.
      yield* TestClock.adjust("5 seconds");
      yield* h.fetch("f", "fixture", data);
      const d = yield* h.call;
      yield* d.report.progress({ done: 20, total: 100, unit: "bytes" });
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

// Bug: a file refused on fresh links too was tried for good, a look-up each
// time, while Settings said when Arroxy stops.
it.effect(
  "a fetch refused on fresh links too ends once it failed for as long as Settings says, and never where they say to go on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "http://fixture.test/item/f";
      yield* h.probe("p", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      const ends = (task: string) =>
        Effect.gen(function* () {
          const met: Array<string> = [];
          for (let i = 0; i < 20; i++) {
            yield* h.fetch(task, "fixture", data);
            const { e } = yield* h.finish(yield* h.call, { error: failing({ _tag: "reprobe" }) });
            met.push(e._tag === "failed" ? e.failure.code : e._tag);
            if (e._tag === "failed") return met;
            if (e._tag === "hold") yield* TestClock.adjust("1 hour");
          }
          return met;
        });
      h.set.giveUpAfter = "never";
      expect(yield* ends("goes on")).not.toContain("kept_failing");
      h.set.giveUpAfter = "hour";
      const met = yield* ends("ends");
      expect(met.at(-1)).toBe("kept_failing");
      // One look-up for each of the seven times an hour of trying makes.
      expect(met.filter((x) => x === "reprobe")).toHaveLength(7);
    }),
);

it.effect(
  "subtitles refused again and again keep the ones that came, last once they failed four times over some three minutes, never sooner for a Try now pressed often, and leave other videos' subtitles their try",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "http://fixture.test/item/f";
      yield* h.probe("p", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      // Whether a refusal's hold lasts; the first asks for a look-up instead.
      const refused = (task: string, tryAt?: number) =>
        Effect.gen(function* () {
          const started = yield* h.fetch(task, "fixture", data, {
            request: "subtitles",
            role: "extra",
            ...(tryAt === undefined ? {} : { tryAt }),
          });
          expect(started).toEqual({ _tag: "started" });
          const got = [{ format: "en.vtt", parts: ["subtitle:en"], path: "/work/subtitle.en.vtt" }];
          const { e } = yield* h.finish(yield* h.call, {
            error: { ...failing({ _tag: "reprobe" }), fetched: got } as DownloaderError,
          });
          expect(e).toMatchObject({ got });
          return e._tag === "hold" ? (e.hold as Hold).lasting === true : e._tag;
        });
      for (const task of ["a", "b", "c", "d"])
        expect([yield* refused(task), yield* refused(task)]).toEqual(["reprobe", false]);
      const waited: Array<unknown> = [];
      const pressed: Array<unknown> = [];
      for (let i = 0; i < 3; i++) {
        yield* TestClock.adjust("1 second");
        pressed.push(yield* refused("d", (yield* Clock.currentTimeMillis) * 1000));
      }
      for (let i = 0; i < 3; i++) {
        yield* TestClock.adjust("10 minutes");
        waited.push(yield* refused("a"));
      }
      expect([pressed, waited]).toEqual([
        [false, false, false],
        [false, false, true],
      ]);
    }),
);

// The format's own trouble, as a surround track its site refuses.
it.effect(
  "a fetch says which format it won't get past once fresh links are refused too, it failed three times alike or it ends, never for its drive, its folder or a site that doesn't answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "http://fixture.test/item/f";
      yield* h.probe("p", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      // `away`: its folder's drive is gone as each ends.
      const ends = (task: string, error: DownloaderError, times: number, away = false) =>
        Effect.gen(function* () {
          const out: Array<string | undefined> = [];
          for (let i = 0; i < times; i++) {
            yield* h.fetch(task, "fixture", data);
            const call = yield* h.call;
            if (away) h.gone.add(h.dir);
            const { e } = yield* h.finish(call, { error });
            h.gone.delete(h.dir);
            out.push((e as { readonly stuck?: string }).stuck);
            yield* TestClock.adjust("20 minutes");
          }
          return out;
        });
      const of = (cls: DownloaderClass, code = "test") =>
        ({ ...failing(cls), code, format: "dolby" }) as DownloaderError;
      const none = undefined;
      expect({
        refused: yield* ends("a", of({ _tag: "reprobe" }), 2),
        failing: yield* ends("b", of({ _tag: "backoff" }), 3),
        ended: yield* ends("c", of({ _tag: "final" }), 1),
        silent: yield* ends("d", of({ _tag: "backoff", noAnswer: true }), 3),
        // The fifth is the last.
        drive: yield* ends("e", of({ _tag: "backoff" }, "write"), 5),
        folder: yield* ends("f", of({ _tag: "reprobe" }), 1, true),
      }).toEqual({
        refused: [none, "dolby"],
        failing: [none, none, "dolby"],
        ended: ["dolby"],
        silent: [none, none, none],
        drive: [none, none, none, none, none],
        folder: [none],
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
      e: { _tag: "hold", hold: { code: "drive_error", params: { path: path.dirname(dir) } } },
    });
    // A folder this machine can't use, here a file: no downloader starts, and
    // picking a folder fixes it.
    const file = path.join(dir, "not-a-folder");
    fs.writeFileSync(file, "");
    yield* TestClock.adjust("1 minute");
    yield* fetch("h", "example.org", data, { folder: file });
    expect(yield* end).toMatchObject({
      e: { _tag: "failed", failure: { code: "pick_folder", params: { path: file } } },
    });
  }),
);

// Bug: it tried again for ever, saying it was trying the site.
it.effect(
  "a download whose own file in its work folder the OS refuses fails and names the file",
  () =>
    Effect.gen(function* () {
      const { probe, fetch, call, end, finish } = yield* setup;
      yield* probe("a", "https://example.org/a");
      const ok = yield* finish(yield* call, { ok: probed("https://example.org/a") });
      const data = ((ok.e as { value: Probed }).value as Probed).fetchData;
      const real = { rename: fileOps.rename, pause: fileOps.pause };
      yield* Effect.addFinalizer(() => Effect.sync(() => void Object.assign(fileOps, real)));
      let refused = "";
      fileOps.rename = (from, dest) => {
        if (!path.basename(dest).startsWith(".kept.")) return real.rename(from, dest);
        refused = dest;
        return Promise.reject(
          Object.assign(
            new Error(`EPERM: operation not permitted, rename '${from}' -> '${dest}'`),
            {
              code: "EPERM",
            },
          ),
        );
      };
      fileOps.pause = () => Promise.resolve();
      yield* TestClock.adjust("1 minute");
      yield* fetch("f", "example.org", data);
      // Another program may hold it for a moment, so it is tried for seconds.
      const goingOn = Effect.forever(TestClock.adjust("500 millis"));
      const ended = yield* Effect.raceFirst(end, goingOn);
      expect(refused).not.toBe("");
      expect(ended).toMatchObject({
        e: {
          _tag: "failed",
          failure: { code: "drive_failed", params: { output: expect.stringContaining(refused) } },
        },
      });
    }),
);

// Bug: it said it was trying the site again, and tried every 10 minutes for
// ever.
it.effect(
  "a download whose drive goes on reporting errors names its folder, a restart included, tries for some minutes whatever the site made it wait before and however often Try now is pressed, then fails, and a try that gets further starts those minutes over",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.probe("a", "https://example.org/a");
      const ok = yield* h.finish(yield* h.call, { ok: probed("https://example.org/a") });
      const data = ((ok.e as { value: Probed }).value as Probed).fetchData;
      const drive: DownloaderError = {
        _tag: "engine_error",
        code: "write",
        class: { _tag: "backoff" },
        raw: "ERROR: unable to write data: [Errno 5] Input/output error",
      };
      const work = path.join(h.dir, "work");
      fs.mkdirSync(work);
      let wait = 60;
      const said = (hold: Hold) => {
        wait = (hold.until! - hold.since) / S;
        return [hold.code, (hold.params as { readonly path?: string }).path, wait];
      };
      // One try, once the last wait is over or pressed past it.
      const tries = (error: DownloaderError, more: { done?: number; pressed?: true } = {}) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(more.pressed === true ? "1 minute" : `${wait} seconds`);
          const tryAt =
            more.pressed === true ? { tryAt: (yield* Clock.currentTimeMillis) * 1000 } : {};
          expect(yield* h.fetch("f", "example.org", data, { folder: work, ...tryAt })).toEqual({
            _tag: "started",
          });
          const c = yield* h.call;
          if (more.done !== undefined)
            yield* c.report.progress({ done: more.done, total: 100, unit: "bytes" });
          const e = (yield* h.finish(c, { error })).e as Record<string, unknown>;
          return e["_tag"] === "hold" ? said(e["hold"] as Hold) : e;
        });
      for (let i = 0; i < 4; i++) yield* tries(failing({ _tag: "backoff" }));
      const waits = [5, 30, 120, 600].map((s) => ["drive_error", h.dir, s]);
      expect([yield* tries(drive), yield* tries(drive)]).toEqual(waits.slice(0, 2));
      expect(yield* tries(drive, { done: 10 })).toEqual(waits[0]);
      expect([yield* tries(drive), yield* tries(drive)]).toEqual(waits.slice(1, 3));
      yield* h.restart;
      const early = yield* h.fetch("f", "example.org", data, { folder: work });
      expect(said((early as { readonly hold: Hold }).hold)).toEqual(waits[2]);
      expect(yield* tries(drive)).toEqual(waits[3]);
      for (let i = 0; i < 2; i++) expect(yield* tries(drive, { pressed: true })).toEqual(waits[3]);
      expect(yield* tries(drive)).toEqual({
        _tag: "failed",
        failure: { code: "drive_failed", params: { path: h.dir, output: drive.raw } },
      });
      // Its files go to another drive's folder since: the error isn't that one's.
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("g", "example.org", data, { folder: work });
      yield* h.finish(yield* h.call, { error: drive });
      const other = path.join(h.dir, "other", "work");
      fs.mkdirSync(other, { recursive: true });
      yield* TestClock.adjust("4 seconds");
      expect(yield* h.fetch("g", "example.org", data, { folder: other })).toEqual({
        _tag: "started",
      });
    }),
);

it.effect(
  "a finished file its drive cut short waits for the drive or, where that is gone since, for its folder, and either end says that it was lost",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.probe("a", "https://example.org/a");
      const ok = yield* h.finish(yield* h.call, { ok: probed("https://example.org/a") });
      const data = (ok.e as { value: Probed }).value.fetchData;
      const work = path.join(h.dir, "work");
      const film = path.join(work, "137.mp4");
      for (const [code, left] of [
        ["drive_error", false],
        ["folder_offline", true],
      ] as const) {
        yield* TestClock.adjust("1 minute");
        fs.mkdirSync(work, { recursive: true });
        fs.writeFileSync(film, "film");
        yield* h.fetch("f", "example.org", data, { folder: work });
        const c = yield* h.call;
        if (left) h.gone.add(work);
        const { e } = yield* h.finish(c, { ok: [{ path: film, parts: ["v"], bytes: 5 }] });
        expect(e).toMatchObject({
          _tag: "hold",
          hold: { code },
          lost: expect.stringContaining("shorter"),
        });
      }
    }),
);

it.effect(
  "Try now lets one step through a cooldown as its trial, the others Try now let up waiting on that trial, and the trial's end decides for every step, a failed trial's cooldown naming the try",
  () =>
    Effect.gen(function* () {
      const { keys, told, probe, call, finish } = yield* setup;
      yield* probe("a", "https://example.org/a");
      yield* finish(yield* call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      yield* TestClock.adjust("1 minute");
      // A Try now older than the cooldown passes nothing.
      const held = yield* probe("b", "https://example.org/b", { tryAt: 0 });
      expect(held).toMatchObject({ _tag: "hold" });
      // No try has failed yet: the cooldown names none.
      expect((held as { readonly hold: Hold }).hold.params).toEqual({ site: "example.org" });
      expect(yield* probe("b", "https://example.org/b", { tryAt: 30 * S })).toEqual({
        _tag: "started",
      });
      // One trial at a time: another step Try now let up waits on it, and
      // says so.
      const waiting = yield* probe("c", "https://example.org/c", { tryAt: 30 * S });
      expect(waiting).toMatchObject({
        _tag: "hold",
        hold: {
          code: "after_trial",
          params: { site: "example.org" },
          tryNow: false,
          startNow: false,
        },
      });
      // It failed: the cooldown starts again, as long as the site says, spending every
      // earlier Try now, and the step waiting on the trial hears it at once.
      told.length = 0;
      expect(
        yield* finish(yield* call, {
          error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
        }),
      ).toMatchObject({
        e: {
          hold: {
            code: "cooldown",
            params: { tried: [{ identity: "anonymous", answer: "slow_down" }] },
            since: 60 * S,
            until: 660 * S,
          },
        },
      });
      expect(told).toContain((waiting as { hold: Hold }).hold.line);
      expect(yield* probe("c", "https://example.org/c", { tryAt: 30 * S })).toMatchObject({
        _tag: "hold",
        hold: { until: 660 * S, params: { tried: [{ answer: "slow_down" }] } },
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* probe("c", "https://example.org/c", { tryAt: 61 * S })).toEqual({
        _tag: "started",
      });
      // It succeeded: the cooldown ends for every step on it, waking them.
      const c = yield* call;
      keys.length = 0;
      yield* finish(c, { ok: probed(c.link) });
      yield* TestClock.adjust("5 seconds");
      expect(woke(keys, held)).toBe(true);
      expect(yield* probe("d", "https://example.org/d")).toEqual({ _tag: "started" });
    }),
);

// ARCHITECTURE.md, Waits, "A site that turned Arroxy away is tried by one".
it.effect(
  "once a site's wait is over one look-up tries it for all, a site that refuses again waits twice as long as before, up to six hours and over a restart too, and one that let Arroxy in for as long as the last wait starts over",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      const slow = failing({ _tag: "cooldown", on: "site" });
      let n = 0;
      const look = () => h.probe(`t${++n}`, `https://example.org/${n}`);
      const next = Effect.andThen(TestClock.adjust("5 seconds"), Effect.suspend(look));
      // How many minutes the site is closed for after this answer.
      const refused = Effect.gen(function* () {
        const at = Number(yield* Clock.currentTimeMillis) * 1000;
        const { e } = yield* h.finish(yield* h.call, { error: slow });
        const { hold } = e as { readonly hold: Hold };
        expect(hold.code).toBe("cooldown");
        return (hold.until! - at) / (60 * S);
      });
      const letIn = Effect.gen(function* () {
        const c = yield* h.call;
        yield* h.finish(c, { ok: probed(c.link) });
      });
      yield* look();
      expect(yield* refused).toBe(15);
      for (const [waited, then] of [
        [15, 30],
        [30, 60],
        [60, 120],
        [120, 240],
        [240, 360],
        [360, 360],
      ] as const) {
        if (waited === 60) yield* h.restart;
        yield* TestClock.adjust(`${waited} minutes`);
        expect(yield* look()).toEqual({ _tag: "started" });
        expect(yield* next).toMatchObject({ _tag: "hold", hold: { code: "after_trial" } });
        expect(yield* refused).toBe(then);
      }
      yield* TestClock.adjust("6 hours");
      expect(yield* look()).toEqual({ _tag: "started" });
      yield* letIn;
      // In at full speed, two out at once; refused again sooner than the last
      // wait was long.
      for (let i = 0; i < 2; i++) expect(yield* next).toEqual({ _tag: "started" });
      for (let i = 0; i < 2; i++) yield* letIn;
      yield* h.restart;
      expect(yield* next).toEqual({ _tag: "started" });
      expect(yield* refused).toBe(360);
      yield* TestClock.adjust("6 hours");
      expect(yield* look()).toEqual({ _tag: "started" });
      yield* letIn;
      yield* TestClock.adjust("6 hours");
      expect(yield* next).toEqual({ _tag: "started" });
      expect(yield* refused).toBe(15);
    }),
);

it.effect(
  "look-ups a site refuses that went out before it closed or opened are one refusal: they never double its wait, nor end the try of the one that tries for all",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 9 } });
      yield* h.otherSites({ pause: 1000 });
      const slow = failing({ _tag: "cooldown", on: "site" });
      const calls: Array<Call> = [];
      for (const task of ["a", "b", "c", "d"]) {
        yield* TestClock.adjust("5 seconds");
        yield* h.probe(task, `https://example.org/${task}`);
        calls.push(yield* h.call);
      }
      const closedUntil = Effect.map(
        h.sites.gate("example.org"),
        (g) => Date.parse(g.connections[0]!.closed!.until) / 1000,
      );
      yield* h.finish(calls[0]!, { error: slow });
      expect(yield* closedUntil).toBe(20 + 900);
      yield* TestClock.adjust("10 seconds");
      yield* h.finish(calls[1]!, { error: slow });
      expect(yield* closedUntil).toBe(30 + 900);
      // Those still out say something now and then, or they would be stopped.
      for (let done = 1; done <= 15; done++) {
        yield* TestClock.adjust("1 minute");
        for (const c of calls.slice(2))
          yield* (c.report as ProbeReport).progress({ unit: "bytes", done });
      }
      expect(yield* h.probe("e", "https://example.org/e")).toEqual({ _tag: "started" });
      const tries = yield* h.call;
      yield* h.finish(calls[2]!, { error: slow });
      yield* TestClock.adjust("5 seconds");
      const waits = yield* h.probe("f", "https://example.org/f");
      expect(waits).toMatchObject({ hold: { code: "after_trial" } });
      yield* h.finish(tries, { ok: probed(tries.link) });
      expect(yield* h.probe("f", "https://example.org/f")).toEqual({ _tag: "started" });
      const { e } = yield* h.finish(calls[3]!, { error: slow });
      const at = Number(yield* Clock.currentTimeMillis) * 1000;
      expect((e as { readonly hold: Hold }).hold.until).toBe(at + 900 * S);
    }),
);

it.effect(
  "a look-up that waited for its slot as its site closed is not sent, and a shorter refusal after one that named its reset leaves no Try now past it",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 9 } });
      yield* h.otherSites({ pause: 1000 });
      const link = (task: string) => `https://example.org/${task}`;
      yield* h.probe("a", link("a"));
      const a = yield* h.call;
      yield* TestClock.adjust("5 seconds");
      yield* h.probe("b", link("b"));
      const b = yield* h.call;
      yield* TestClock.adjust("5 seconds");
      const lease = yield* h.pauseLease;
      const waits = yield* Effect.forkChild(h.probe("c", link("c")));
      yield* Deferred.await(lease.entered);
      yield* h.finish(a, {
        error: failing({ _tag: "cooldown", on: "site", after: 2 * 3_600_000 }),
      });
      yield* Deferred.succeed(lease.go, undefined);
      expect(yield* Fiber.join(waits)).toMatchObject({ hold: { code: "quota" } });
      expect(yield* Queue.size(h.calls)).toBe(0);
      yield* h.finish(b, { error: failing({ _tag: "cooldown", on: "site", blocked: true }) });
      yield* TestClock.adjust("1 minute");
      const tryAt = yield* h.stamp;
      yield* TestClock.adjust("1 second");
      expect(yield* h.probe("c", link("c"), { tryAt })).toMatchObject({
        hold: { code: "quota", tryNow: false, until: (10 + 7200) * S },
      });
    }),
);

it.effect(
  "a download that tries a closed site and gets nothing for ten minutes holds the others no longer: the next one tries, and they still wait for its answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9 } });
      yield* h.otherSites({ pause: 1000, atOnce: 9 });
      const data = yield* lookedUp(h);
      const look = (task: string) => h.probe(task, `https://example.org/${task}`);
      yield* look("a");
      yield* h.finish(yield* h.call, { error: failing({ _tag: "cooldown", on: "site" }) });
      yield* TestClock.adjust("15 minutes");
      expect(yield* h.fetch("hangs", "example.org", data)).toEqual({ _tag: "started" });
      yield* h.call;
      yield* TestClock.adjust("9 minutes");
      const waits = yield* look("b");
      expect(waits).toMatchObject({ hold: { code: "after_trial" } });
      const woken = yield* Effect.forkChild(h.wakes(waits), { startImmediately: true });
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(woken);
      expect(yield* look("b")).toEqual({ _tag: "started" });
      const b = yield* h.call;
      yield* TestClock.adjust("5 seconds");
      expect(yield* look("c")).toMatchObject({ hold: { code: "after_trial" } });
      yield* h.finish(b, { ok: probed(b.link) });
      expect(yield* look("c")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "one press of Try now on many sends one of them to a closed site, though that one gets no answer for ten minutes",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9, probe: 1 } });
      yield* h.otherSites({ pause: 1000, atOnce: 9 });
      const data = yield* lookedUp(h);
      const link = (task: string) => `https://example.org/${task}`;
      yield* h.probe("a", link("a"));
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 1_800_000 }),
      });
      yield* TestClock.adjust("1 minute");
      const tryAt = yield* h.stamp;
      yield* TestClock.adjust("1 second");
      const press = (task: string) => h.fetch(task, "example.org", data, { tryAt });
      expect(yield* press("hangs")).toEqual({ _tag: "started" });
      yield* TestClock.adjust("10 minutes");
      expect(yield* press("next")).toMatchObject({ hold: { code: "cooldown" } });
    }),
);

// ARCHITECTURE.md, Waits, "A site that turned Arroxy away is tried by one".
it.effect(
  "one look-up signed in tries for the account and for the whole site: refused as that account, it opens the site for the rest; refused as the site, it leaves the account's try to the next",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      yield* signedInAt(h, "example.org");
      const slow = (on: "site" | "account") => ({ error: failing({ _tag: "cooldown", on }) });
      const look = (task: string, use: "always" | "needed") =>
        Effect.gen(function* () {
          yield* TestClock.adjust("15 seconds");
          h.signInSettings.use = use;
          return yield* h.probe(task, `https://example.org/${task}`);
        });
      const started = { _tag: "started" };
      const closeBoth = Effect.gen(function* () {
        expect(yield* look("in", "always")).toEqual(started);
        yield* h.finish(yield* h.call, slow("account"));
        expect(yield* look("out", "needed")).toEqual(started);
        yield* h.finish(yield* h.call, slow("site"));
      });
      yield* closeBoth;
      yield* TestClock.adjust("20 minutes");
      expect(yield* look("both", "always")).toEqual(started);
      const both = yield* h.call;
      expect(yield* look("rest", "needed")).toMatchObject({ hold: { code: "after_trial" } });
      yield* h.finish(both, slow("account"));
      expect(yield* look("rest", "needed")).toEqual(started);
      const rest = yield* h.call;
      // Open, not tried by the next alone.
      expect(yield* look("beside", "needed")).toEqual(started);
      const beside = yield* h.call;
      yield* h.finish(beside, { ok: probed(beside.link) });
      yield* h.finish(rest, { ok: probed(rest.link) });
      expect(yield* look("both", "always")).toMatchObject({ hold: { code: "cooldown" } });

      yield* TestClock.adjust("30 minutes");
      expect(yield* look("again", "needed")).toEqual(started);
      yield* h.finish(yield* h.call, slow("site"));
      yield* TestClock.adjust("1 hour");
      expect(yield* look("both", "always")).toEqual(started);
      yield* h.finish(yield* h.call, slow("site"));
      const gate = yield* h.sites.gate("example.org");
      expect(gate.connections[0]).toMatchObject({ closed: {}, closedAccounts: [] });
      yield* TestClock.adjust("2 hours");
      expect(yield* look("both", "always")).toEqual(started);
      const last = yield* h.call;
      expect(yield* look("other", "always")).toMatchObject({ hold: { code: "after_trial" } });
      yield* h.finish(last, { ok: probed(last.link) });
      expect(yield* look("other", "always")).toEqual(started);
    }),
);

it.effect(
  "once a site's wait is over, downloads its own servers don't serve go on beside the look-up that tries it, and one of them that Try now lets past the wait tries it for no one",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9 } });
      const link = (v: string) => `https://vimeo.com/${v}`;
      yield* h.probe("a", link("1"));
      const { e } = yield* h.finish(yield* h.call, { ok: probed(link("1")) });
      const data = (e as { readonly value: Probed }).value.fetchData;
      yield* TestClock.adjust("1 minute");
      yield* h.probe("b", link("2"));
      yield* h.finish(yield* h.call, { error: failing({ _tag: "cooldown", on: "site" }) });
      expect(yield* h.fetch("f", "vimeo", data)).toMatchObject({ hold: { code: "cooldown" } });
      yield* TestClock.adjust("1 minute");
      const tryAt = yield* h.stamp;
      expect(yield* h.fetch("f", "vimeo", data, { tryAt })).toEqual({ _tag: "started" });
      const f = yield* h.call;
      expect(yield* h.probe("c", link("3"))).toMatchObject({ hold: { code: "cooldown" } });
      yield* h.finish(f, { ok: [] });
      expect(yield* h.probe("c", link("3"))).toMatchObject({ hold: { code: "cooldown" } });
      yield* TestClock.adjust("15 minutes");
      expect(yield* h.probe("c", link("3"))).toEqual({ _tag: "started" });
      expect(yield* h.probe("d", link("4"))).toMatchObject({ hold: { code: "after_trial" } });
      expect(yield* h.fetch("g", "vimeo", data)).toEqual({ _tag: "started" });
    }),
);

// Bug: one file's server that asked to slow down closed the whole site, its
// look-ups and every other download there.
it.effect(
  "a file refused by a server that only keeps its site's files waits by itself, as long as it was told or longer each time in a row, a restart included, while the site's look-ups and other files go on; subtitles refused so hold extras alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9, probe: 9 } });
      const link = (v: string) => `https://vimeo.com/${v}`;
      const data = yield* lookedUp(h, link("1"));
      const slow = failing({ _tag: "cooldown", on: "site" });
      const refused = (error: DownloaderError, x: Parameters<typeof h.fetch>[3] = {}) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          expect(yield* h.fetch("a", "vimeo", data, x)).toEqual({ _tag: "started" });
          const { e } = yield* h.finish(yield* h.call, { error });
          const { code, params, since, until, tryNow } = (e as { readonly hold: Hold }).hold;
          return { code, params, wait: until! - since, tryNow };
        });
      const MINUTE = 60 * S;
      expect(yield* refused(slow)).toMatchObject({
        code: "cooldown",
        wait: 15 * MINUTE,
        tryNow: true,
      });
      expect(yield* h.fetch("b", "vimeo", data)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { ok: [] });
      expect(yield* h.probe("c", link("2"))).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { ok: probed(link("2")) });
      expect((yield* h.sites.gate("vimeo")).connections[0]?.closed).toBeUndefined();

      yield* TestClock.adjust("15 minutes");
      expect(yield* refused(slow)).toMatchObject({ wait: 30 * MINUTE });
      yield* h.restart;
      expect(yield* h.fetch("a", "vimeo", data)).toMatchObject({ _tag: "hold" });
      const tryAt = yield* h.stamp;
      expect(
        yield* refused(failing({ _tag: "cooldown", on: "site", blocked: true }), { tryAt }),
      ).toMatchObject({
        code: "blocked",
        params: { tried: [{ answer: "blocked" }] },
        wait: 60 * MINUTE,
      });
      yield* TestClock.adjust("1 hour");
      expect(
        yield* refused(failing({ _tag: "cooldown", on: "site", after: 100_000 })),
      ).toMatchObject({ wait: 100 * S });

      yield* TestClock.adjust("1 minute");
      const extra = { request: "subtitles", role: "extra" } as const;
      yield* h.fetch("s", "vimeo", data, extra);
      yield* h.finish(yield* h.call, { error: slow });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("t", "vimeo", data, extra)).toMatchObject({
        hold: { code: "cooldown" },
      });
      expect(yield* h.probe("d", link("3"))).toEqual({ _tag: "started" });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["signed out"], ["signed in"]])(
  "once a site's file servers refused three different files with none let in since, though one from before still runs, the rest wait and one tries at a time, while look-ups go on; the first that gets through lets all go: %s",
  ([as]) =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9, probe: 9 } });
      if (as === "signed in") yield* signedInAt(h, "youtube");
      const link = (n: number) => `https://www.youtube.com/watch?v=aaaaaaaaa0${n}`;
      const data = yield* lookedUp(h, link(1));
      const fetch = (task: string) =>
        Effect.andThen(TestClock.adjust("1 minute"), h.fetch(task, "youtube", data));
      const refused = { error: failing({ _tag: "cooldown", on: "site" }) };
      yield* fetch("running");
      const running = yield* h.call;
      yield* running.report.progress({ done: 10, total: 100, unit: "bytes" });
      for (const task of ["a", "b", "c"]) {
        expect(yield* fetch(task)).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.call, refused);
      }
      expect(yield* fetch("d")).toMatchObject({ hold: { code: "site_failing" } });
      if (as === "signed in") {
        const tryAt = yield* h.stamp;
        expect(yield* h.fetch("a", "youtube", data, { tryAt })).toMatchObject({
          hold: { code: "cooldown", tryNow: false, tryAsAccount: true },
        });
        yield* h.sites.tryAsAccount({ task: "a", epoch: 1 }, tryAt, ["youtube"]);
        expect(yield* h.fetch("a", "youtube", data, { tryAt })).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.call, refused);
      }
      expect(yield* h.probe("l", link(2))).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { ok: probed(link(2)) });
      yield* TestClock.adjust("5 minutes");
      expect(yield* fetch("d")).toEqual({ _tag: "started" });
      const d = yield* h.call;
      expect(yield* fetch("e")).toMatchObject({ hold: { code: "site_failing" } });
      yield* h.finish(d, { ok: [] });
      expect(yield* fetch("e")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a site closed to the person's account, or to everyone, lets one download through as that account only on their yes to that very press; refused, the wait starts again, longer, and the press is spent; let in, the rest go on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* signedInAt(h, "youtube");
      const link = (n: number) => `https://www.youtube.com/watch?v=aaaaaaaaa0${n}`;
      const account = failing({ _tag: "cooldown", on: "account" });
      const site = failing({ _tag: "cooldown", on: "site" });
      const press = (task: string, yes: boolean) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          const tryAt = yield* h.stamp;
          if (yes) yield* h.sites.tryAsAccount({ task: task, epoch: 1 }, tryAt, ["youtube"]);
          return tryAt;
        });
      yield* h.probe("a", link(1));
      yield* h.finish(yield* h.call, { error: account });
      for (const error of [account, site]) {
        const held = yield* h.probe("b", link(2), { tryAt: yield* press("b", false) });
        expect(held).toMatchObject({
          hold: { code: "cooldown", tryNow: false, tryAsAccount: true },
        });
        const tryAt = yield* press("b", true);
        // Another download's yes says nothing of this one.
        expect(yield* h.probe("c", link(3), { tryAt })).toMatchObject({ _tag: "hold" });
        expect(yield* h.probe("b", link(2), { tryAt })).toEqual({ _tag: "started" });
        const { e } = yield* h.finish(yield* h.call, { error });
        const { since, until } = (e as { readonly hold: Hold }).hold;
        expect(until! - since).toBeGreaterThanOrEqual(900 * S);
        expect(yield* h.probe("b", link(2), { tryAt })).toMatchObject({
          hold: { code: "cooldown" },
        });
        // A later press needs a yes of its own.
        expect(yield* h.probe("b", link(2), { tryAt: yield* press("other", true) })).toMatchObject({
          hold: { code: "cooldown" },
        });
      }
      const tryAt = yield* press("b", true);
      expect(yield* h.probe("b", link(2), { tryAt })).toEqual({ _tag: "started" });
      const c = yield* h.call;
      expect(c.run.cookies).toBeDefined();
      yield* h.finish(c, { ok: probed(link(2)) });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", link(3))).toEqual({ _tag: "started" });
    }),
);

// Bug: a yes for a page's own site let its video out as the account another
// site had closed to, and one for the video's site did nothing for a page that
// waits there.
it.effect(
  "a yes to Try now as an account counts at the site and for the account it was asked for alone: one for a page's own site lets nothing out at its video's, whose own yes lets the page go, and another account signed in since is asked for anew",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* signedInAt(h, "youtube");
      yield* signedInAt(h, "example.org");
      const video = "https://www.youtube.com/watch?v=aBcDeFgHiJk";
      const page = "https://example.org/a";
      const held = { hold: { params: { site: "youtube" }, tryNow: false, tryAsAccount: true } };
      const press = (task: string, at: string) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          const tryAt = yield* h.stamp;
          yield* h.sites.tryAsAccount({ task: task, epoch: 1 }, tryAt, [at]);
          return { tryAt };
        });
      yield* h.probe("a", page);
      const slow = failing({
        _tag: "cooldown",
        on: "site",
        after: 3_600_000,
        host: "www.youtube.com",
      });
      yield* h.finish(yield* h.call, { error: slow });
      expect(yield* h.probe("a", page, yield* press("a", "example.org"))).toMatchObject(held);
      expect(yield* h.probe("v", video, yield* press("v", "example.org"))).toMatchObject(held);
      expect(yield* h.probe("a", page, yield* press("a", "youtube"))).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { error: slow });
      const yes = yield* press("v", "youtube");
      yield* h.push("youtube", [
        {
          name: rules.sessionCookiesOf("youtube")[0]!,
          value: "another",
          domain: rules.hostsOf("youtube")[0]!,
          path: "/",
        },
      ]);
      expect(yield* h.probe("v", video, yes)).toMatchObject(held);
      expect(yield* h.probe("v", video, yield* press("v", "youtube"))).toEqual({
        _tag: "started",
      });
    }),
);

// Bug: the yes sent it past the bot check signed out, and the account was never
// tried.
it.effect(
  "a look-up a bot check sent on to the account, which the site then closed too, goes out as the account on the yes to that, not signed out, and started over it asks for a yes again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const link = "https://example.org/a";
      const bot = failing({ _tag: "downloader", why: "turned_away", bot: true });
      const slow = failing({ _tag: "cooldown", on: "account" });
      yield* h.probe("a", link);
      yield* h.finish(yield* h.call, { error: bot });
      yield* TestClock.adjust("1 minute");
      yield* h.probe("a", link);
      const { e } = yield* h.finish(yield* h.call, { error: slow });
      expect(e).toMatchObject({ hold: { tryAsAccount: true } });
      yield* TestClock.adjust("1 minute");
      const tryAt = yield* h.stamp;
      yield* h.sites.tryAsAccount({ task: "a", epoch: 1 }, tryAt, ["example.org"]);
      expect(yield* h.probe("a", link, { tryAt, epoch: 2 })).toMatchObject({ _tag: "hold" });
      expect(yield* h.probe("a", link, { tryAt })).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["signed out"], ["signed in"]])(
  "a file's own server that names a time over an hour off holds it until then, and no Try now passes that, a yes to the account included: %s",
  ([as]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      if (as === "signed in") yield* signedInAt(h, "youtube");
      const data = yield* lookedUp(h, "https://www.youtube.com/watch?v=aaaaaaaaa01");
      yield* h.fetch("a", "youtube", data);
      const { e } = yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 2 * 3600_000 }),
      });
      const held = { hold: { code: "quota", params: { site: "youtube" }, tryNow: false } };
      expect(e).toMatchObject(held);
      expect((e as { readonly hold: Hold }).hold.tryAsAccount).toBeUndefined();
      yield* TestClock.adjust("1 minute");
      const tryAt = yield* h.stamp;
      yield* h.sites.tryAsAccount({ task: "a", epoch: 1 }, tryAt, ["youtube"]);
      expect(yield* h.fetch("a", "youtube", data, { tryAt })).toMatchObject(held);
    }),
);

it.effect(
  "a site's history says of each request, the newest first, what the site answered, until when that closed it and whether the site named the time, as whom, by which downloader and for which download, a page at a time and across a restart; it keeps the newest 1,000, and a removed download's without its id",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* signedInAt(h, "youtube");
      const link = (n: number) => `https://www.youtube.com/watch?v=aaaaaaaaa0${n}`;
      const ask = (task: string, n: number, outcome: Parameters<typeof h.finish>[1]) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          expect(yield* h.probe(task, link(n))).toEqual({ _tag: "started" });
          yield* h.finish(yield* h.call, outcome);
        });
      yield* h.sql`INSERT INTO sites_answers (site, route, account, kind, at, answer, named)
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
        SELECT 'youtube', 'direct', 'anonymous', 'look_up', 0, 'served', 0 FROM n`;
      yield* ask("a", 1, { ok: probed(link(1)) });
      yield* ask("b", 2, { error: failing({ _tag: "backoff" }) });
      yield* ask("c", 3, {
        error: failing({ _tag: "cooldown", on: "account", after: 600_000 }),
      });
      yield* h.sites.taskRemoved("a");
      yield* h.restart;
      const [account] = (yield* h.sites.gate("youtube")).accounts;
      const its = {
        account: account!.account,
        kind: "look_up",
        downloader: "fake",
        route: "direct",
      };
      const newest = yield* h.sites.history("youtube", 2);
      const c = { ...its, answer: "slow_down", named: true, task: "c" };
      expect(newest).toMatchObject([c, { ...its, answer: "error", until: undefined, task: "b" }]);
      expect(newest[0]!.until! - newest[0]!.at).toBe(600 * S);
      const older = yield* h.sites.history("youtube", 5000, newest[1]!.id);
      expect(older[0]).toMatchObject({ ...its, answer: "served", task: undefined });
      // The 1,000 left as the first request was noted, but the two read already.
      expect(older).toHaveLength(1000);
      expect(yield* h.sites.history("vimeo", 10)).toEqual([]);
    }),
);

it.effect(
  "a site's history says why each try was refused that led to another, by the next downloader or with the account, nothing of a downloader that sent nothing, and of a page that shows another site's video what each of the two answered",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const said = (site = "example.org") =>
        Effect.map(h.sites.history(site, 50), (rows) =>
          rows.map((r) => [
            r.answer,
            r.account === "anonymous" ? "out" : "in",
            r.downloader,
            r.kind,
          ]),
        );
      // gallery-dl has no reader for it.
      yield* h.tries("n", { ok: probed(h.at("n")) });
      expect(yield* said()).toEqual([["served", "out", "yt-dlp", "look_up"]]);
      yield* h.offered("a");
      yield* Deferred.fail((yield* h.gdl).end, h.away.error);
      yield* h.end;
      yield* h.offered("a");
      yield* h.finish(yield* h.ytd, { error: { _tag: "gone" } });
      expect((yield* said()).slice(0, 2)).toEqual([
        ["served", "out", "yt-dlp", "look_up"],
        ["unclear", "out", "gallery-dl", "look_up"],
      ]);
      const slow = failing({
        _tag: "cooldown",
        on: "site",
        after: 600_000,
        host: "www.youtube.com",
      });
      const page = { link: "https://example.org/clip/p" };
      for (const _ of [1, 2]) {
        yield* h.offered("p", page);
        yield* h.finish(yield* h.ytd, { error: slow });
        yield* TestClock.adjust("11 minutes");
      }
      expect((yield* said()).slice(0, 2)).toEqual([
        ["served", "out", "yt-dlp", "look_up"],
        ["served", "out", "yt-dlp", "look_up"],
      ]);
      expect(yield* said("youtube")).toEqual([
        ["slow_down", "out", "yt-dlp", "look_up"],
        ["slow_down", "out", "yt-dlp", "look_up"],
      ]);
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const clip = "https://example.org/clip/b";
      yield* h.offered("b", { link: clip });
      yield* Deferred.fail(
        (yield* h.ytd).end,
        failing({ _tag: "cooldown", on: "site", blocked: true }),
      );
      yield* h.end;
      yield* h.offered("b", { link: clip });
      yield* h.finish(yield* h.ytd, { ok: probed(clip) });
      expect((yield* said()).slice(0, 2)).toEqual([
        ["served", "in", "yt-dlp", "look_up"],
        ["blocked", "out", "yt-dlp", "look_up"],
      ]);
      // A bare 401 or 403, and an anti-bot challenge.
      for (const [task, why, answer] of [
        ["c", "refused", "unclear"],
        ["d", "bot_check", "bot_check"],
      ] as const) {
        yield* h.offered(task);
        yield* Deferred.fail((yield* h.gdl).end, failing({ _tag: "downloader", why }));
        yield* h.end;
        expect((yield* said())[0]).toEqual([answer, "out", "gallery-dl", "look_up"]);
        yield* h.offered(task);
        yield* h.finish(yield* h.ytd, { ok: probed(h.at(task)) });
      }
      yield* TestClock.adjust("31 days");
      expect(yield* said()).toEqual([]);
    }),
);

// Bug: from a VPN exit, Rumble's 403 read "asked Arroxy to slow down" and
// Vimeo's and Bilibili's refusals "Waiting for a sign-in": a block lifts
// for neither, only for another network or the site letting up.
it.effect(
  "a site that refuses this network holds every step at it as a block, never a wait for a sign-in, which Try now passes as a cooldown's trial, a failed one naming the try, however long it grows, and a restart words it the same; another step's later answer turns it from a block to a cooldown or back, which the steps it holds hear",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const block = failing({ _tag: "cooldown", on: "site", blocked: true });
      const link = (v: string) => `https://vimeo.com/${v}`;
      yield* h.probe("a", link("1"));
      const a = yield* h.call;
      yield* TestClock.adjust("1 minute");
      yield* h.probe("z", link("9"));
      const z = yield* h.call;
      expect(yield* h.finish(a, { error: block })).toMatchObject({
        e: {
          _tag: "hold",
          hold: { code: "blocked", params: { site: "vimeo" }, until: 960 * S, tryNow: true },
        },
      });
      const held = yield* h.probe("b", link("2"));
      expect(held).toMatchObject({
        _tag: "hold",
        hold: { code: "blocked", params: { site: "vimeo" } },
      });
      // A step that went out before it, which the site asks to slow down.
      h.told.length = 0;
      expect(
        yield* h.finish(z, { error: failing({ _tag: "cooldown", on: "site" }) }),
      ).toMatchObject({ e: { hold: { code: "cooldown" } } });
      expect(h.told).toContain((held as { hold: Hold }).hold.line);
      expect(yield* h.probe("b", link("2"))).toMatchObject({ hold: { code: "cooldown" } });
      // Each failed trial doubles it, past an hour too, and it stays a block
      // Try now passes, naming the try.
      // Its trial refused this network: a block again.
      let at = 60 * S;
      for (const until of [1800, 3600, 7200]) {
        yield* TestClock.adjust("1 minute");
        at += 60 * S;
        expect(yield* h.probe("b", link("2"), { tryAt: at })).toEqual({ _tag: "started" });
        expect(yield* h.finish(yield* h.call, { error: block })).toMatchObject({
          e: {
            hold: {
              code: "blocked",
              params: { tried: [{ answer: "blocked" }] },
              until: at + until * S,
              tryNow: true,
            },
          },
        });
      }
      yield* h.restart;
      expect(yield* h.probe("c", link("3"))).toMatchObject({
        _tag: "hold",
        hold: { code: "blocked", params: { site: "vimeo" }, tryNow: true },
      });
      // A site asking to slow down meanwhile makes it a cooldown again.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", link("3"), { tryAt: at + 60 * S })).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* h.call, {
          error: failing({ _tag: "cooldown", on: "site" }),
        }),
      ).toMatchObject({ e: { hold: { code: "cooldown" } } });
    }),
);

// Bug: one expired link to a file held every download at its site, and anew
// after each wait, for as long as it stayed in Downloads.
it.effect(
  "a refused link to a file holds no other download at its site, until the site refuses three different ones in a row, which holds it as a block; a download that gets through starts the count over, and neither a link refused again after the wait nor new ones hold the site anew, however many come before a good one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = (name: string) => `https://example.org/${name}.mp4`;
      const look = (task: string, name: string) =>
        Effect.andThen(TestClock.adjust("1 minute"), h.probe(task, file(name)));
      const refused = (task: string, name: string) =>
        Effect.gen(function* () {
          expect(yield* look(task, name)).toEqual({ _tag: "started" });
          const { e } = yield* h.finish(yield* h.call, {
            error: failing({ _tag: "cooldown", on: "site", blocked: true, oneFile: true }),
          });
          return (e as { readonly hold: Hold }).hold.code;
        });
      const works = (task: string) =>
        Effect.gen(function* () {
          expect(yield* look(task, task)).toEqual({ _tag: "started" });
          yield* h.finish(yield* h.call, { ok: probed(file(task)) });
        });
      expect(yield* refused("a", "a")).toBe("sign_in");
      // The same link again, in another download, is no second one.
      expect(yield* refused("a2", "a")).toBe("sign_in");
      expect(yield* refused("b", "b")).toBe("sign_in");
      yield* works("ok");
      expect(yield* refused("c", "c")).toBe("sign_in");
      expect(yield* refused("d", "d")).toBe("sign_in");
      expect(yield* refused("e", "e")).toBe("blocked");
      expect(yield* look("f", "f")).toMatchObject({ _tag: "hold", hold: { code: "blocked" } });
      yield* TestClock.adjust("15 minutes");
      expect(yield* refused("e", "e")).toBe("sign_in");
      for (const more of ["g", "i", "j", "k", "l", "m", "n"])
        expect(yield* refused(more, more)).toBe("sign_in");
      yield* works("f");
    }),
);

// Bug: an expired link to a file only asked for a sign-in, which no expired
// link gets past.
it.effect(
  "a link to a file that its site refuses with only a status waits as a refused link where a person gave it, and for a sign-in where it is a list's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const error = failing({ _tag: "cooldown", on: "site", blocked: true, oneFile: true });
      const waits = (task: string, x: { readonly fromList?: string } = {}) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          expect(yield* h.probe(task, `https://example.org/${task}.iso`, x)).toEqual({
            _tag: "started",
          });
          const { e } = yield* h.finish(yield* h.call, { error });
          return (e as { readonly hold: Hold }).hold;
        });
      expect(yield* waits("a")).toMatchObject({
        code: "sign_in",
        params: { site: "example.org", why: "link_refused" },
        tryNow: true,
      });
      expect(yield* waits("b", { fromList: "walk" })).toMatchObject({
        code: "sign_in",
        params: { why: "unknown" },
      });
    }),
);

// Bug: YouTube's refusal of a request it can't verify, for want of a site
// proof, read only as "YouTube refused this network", whose help sent the
// person to change networks; yt-dlp's 403 reads the same for both.
it.effect(
  "a block at a site that demands a site proof marks it so, for words that never say whether the site doubted the network or the request, and one at any other site doesn't",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const block = failing({ _tag: "cooldown", on: "site", blocked: true });
      const proofOf = (link: string) =>
        Effect.gen(function* () {
          yield* h.probe(link, link);
          const r = yield* h.finish(yield* h.call, { error: block });
          return (r as { e: { hold: { params: { proof?: unknown } } } }).e.hold.params.proof;
        });
      expect(yield* proofOf("https://www.youtube.com/watch?v=aBcDeFgHiJk")).toBe(true);
      expect(yield* proofOf("https://vimeo.com/1")).toBe(false);
    }),
);

// A cooldown's trial can end in any of the site's answers, and the wait it
// starts names the try whatever it is; a step on the same cooldown that
// wasn't tried, as one signed in while the try went out signed out, hears
// of no try of its own.
it.effect(
  "a Try now the site answers with a cooldown, an error or not at all names the try on the wait it starts, past a step's own backoff or a cooldown, and a signed-in step on the cooldown names no try",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A step the site didn't answer once, before the cooldown.
      expect(yield* h.probe("c", "https://example.org/c")).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", noAnswer: true }) });
      // A Try now past a step's own backoff that the site asks to slow
      // down: the cooldown it starts names the try.
      yield* TestClock.adjust("5 seconds");
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
      // After the site's spacing, inside the backoff.
      yield* TestClock.adjust("3 seconds");
      expect(yield* h.probe("a", "https://example.org/a", { tryAt: 8 * S })).toEqual({
        _tag: "started",
      });
      expect(
        yield* h.finish(yield* h.call, {
          error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
        }),
      ).toMatchObject({
        e: {
          hold: {
            code: "cooldown",
            params: { tried: [{ identity: "anonymous", answer: "slow_down" }] },
          },
        },
      });
      yield* TestClock.adjust("1 minute");
      // The trial gets an error: its own backoff names the try.
      expect(yield* h.probe("b", "https://example.org/b", { tryAt: 30 * S })).toEqual({
        _tag: "started",
      });
      expect(yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) })).toMatchObject(
        {
          e: {
            hold: {
              code: "backoff",
              params: { tried: [{ identity: "anonymous", answer: "server_error" }] },
            },
          },
        },
      );
      // The step the site didn't answer is tried and gets no answer again:
      // it waits on the quiet host, which names the try.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", "https://example.org/c", { tryAt: 90 * S })).toEqual({
        _tag: "started",
      });
      const quiet = yield* h.finish(yield* h.call, {
        error: failing({ _tag: "backoff", noAnswer: true }),
      });
      expect(quiet).toMatchObject({
        e: {
          hold: {
            code: "no_answer",
            params: { tried: [{ identity: "anonymous", answer: "no_answer" }] },
            keys: expect.arrayContaining([expect.stringMatching(/^host-up:/)]),
          },
        },
      });
      // A trial the site asks to slow down: a step signed in, held on that
      // cooldown, wasn't tried.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("d", "https://example.org/d", { tryAt: 150 * S })).toEqual({
        _tag: "started",
      });
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      yield* signedInAt(h, "example.org");
      const signedIn = yield* h.probe("e", "https://example.org/e");
      expect(signedIn).toMatchObject({ _tag: "hold", hold: { code: "cooldown" } });
      expect((signedIn as { readonly hold: Hold }).hold.params).toEqual({ site: "example.org" });
    }),
);

it.effect(
  "a Try now past a step's own backoff, or past the quiet host it already waits on, that the site doesn't answer again waits on the quiet host, naming the try each time the step is offered, and never on a later quiet spell",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const q = "https://example.org/q";
      expect(yield* h.probe("q", q)).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", noAnswer: true }) });
      // After the site's spacing, inside the backoff.
      yield* TestClock.adjust("3 seconds");
      expect(yield* h.probe("q", q, { tryAt: 3 * S })).toEqual({ _tag: "started" });
      const tried = { tried: [{ identity: "anonymous", answer: "no_answer" }] };
      expect(
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", noAnswer: true }) }),
      ).toMatchObject({ e: { hold: { code: "no_answer", params: tried } } });
      // Offered again past the site's spacing.
      yield* TestClock.adjust("3 seconds");
      expect(yield* h.probe("q", q)).toMatchObject({
        hold: { code: "no_answer", params: tried },
      });
      // Another step, already waiting on the quiet host: Try now lets it out
      // as the host's trial, and its silence names the try too.
      const r = "https://example.org/r";
      const waiting = yield* h.probe("r", r);
      expect(waiting).toMatchObject({ hold: { code: "no_answer" } });
      expect((waiting as { readonly hold: Hold }).hold.params).toEqual({ site: "example.org" });
      const pressed = () => Effect.map(Clock.currentTimeMillis, (ms) => Number(ms) * 1000);
      expect(yield* h.probe("r", r, { tryAt: yield* pressed() })).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", noAnswer: true }) }),
      ).toMatchObject({ e: { hold: { code: "no_answer", params: tried } } });
      // The host answers a third step's try, and later turns quiet again
      // from a fourth's silences: q's try was on the spell that ended.
      yield* TestClock.adjust("3 seconds");
      expect(yield* h.probe("s", "https://example.org/s", { tryAt: yield* pressed() })).toEqual({
        _tag: "started",
      });
      const s = yield* h.call;
      yield* (s.report as ProbeReport).progress({ unit: "bytes", done: 1, total: 10 });
      yield* h.finish(s, { ok: probed(s.link) });
      for (let i = 0; i < 2; i++) {
        yield* TestClock.adjust("5 seconds");
        expect(yield* h.probe("t", "https://example.org/t")).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", noAnswer: true }) });
      }
      yield* TestClock.adjust("3 seconds");
      const later = yield* h.probe("q", q);
      expect(later).toMatchObject({ hold: { code: "no_answer" } });
      expect((later as { readonly hold: Hold }).hold.params).toEqual({ site: "example.org" });
    }),
);

// One press of Try now is one try: a trial the site turns back spends it,
// as one it asks to slow down does, so the step doesn't go out again by
// itself past a site that asked to slow down: an error or no answer, an
// error after its first bytes, or a cooldown on another of its limits,
// which ends before the first.
it.effect(
  "a cooldown's trial the site turns back spends its Try now, with an error or no answer, an error after its first bytes, or a cooldown on another limit: once its own wait ends, the step waits out the cooldown, no longer, saying why the try didn't get through, until Try now is pressed again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      yield* TestClock.adjust("1 minute");
      const b = "https://example.org/b";
      let press = 0;
      for (const { error, bytes, answer, wait } of [
        { error: failing({ _tag: "backoff" }), answer: "server_error", wait: "1 minute" },
        {
          error: failing({ _tag: "backoff", noAnswer: true }),
          answer: "no_answer",
          wait: "1 minute",
        },
        {
          error: failing({ _tag: "backoff" }),
          bytes: true,
          answer: "server_error",
          wait: "1 minute",
        },
        {
          error: failing({ _tag: "cooldown", on: { request: "probe" }, after: 60_000 }),
          answer: "slow_down",
          wait: "2 minutes",
        },
      ] as const) {
        // Try now, pressed as the clock reads.
        press = Number(yield* Clock.currentTimeMillis) * 1000;
        expect(yield* h.probe("b", b, { tryAt: press })).toEqual({ _tag: "started" });
        const c = yield* h.call;
        if (bytes === true)
          yield* (c.report as ProbeReport).progress({ unit: "bytes", done: 1, total: 10 });
        yield* h.finish(c, { error });
        // Past its own wait, on the same press.
        yield* TestClock.adjust(wait);
        expect(yield* h.probe("b", b, { tryAt: press })).toMatchObject({
          _tag: "hold",
          hold: {
            code: "cooldown",
            since: 0,
            until: 600 * S,
            params: { tried: [{ identity: "anonymous", answer }] },
            tryNow: true,
          },
        });
      }
      // The press stays spent across a restart; a new one goes out.
      yield* h.restart;
      expect(yield* h.probe("b", b, { tryAt: press })).toMatchObject({
        _tag: "hold",
        hold: { code: "cooldown", until: 600 * S, tryNow: true },
      });
      const again = Number(yield* Clock.currentTimeMillis) * 1000;
      expect(yield* h.probe("b", b, { tryAt: again })).toEqual({ _tag: "started" });
    }),
);

it.effect("a trial a later hold stops is let go, for the next step Try now lets through", () =>
  Effect.gen(function* () {
    const h = yield* setupWith({ slots: { probe: 1 } });
    yield* h.otherSites({ pause: 1000 });
    yield* h.probe("a", "https://example.org/a");
    yield* h.finish(yield* h.call, {
      error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
    });
    yield* fillLookUps(h);
    yield* TestClock.adjust("1 minute");
    // Past the cooldown as its trial, the slot holds it: the trial is let go.
    expect(yield* h.probe("b", "https://example.org/b", { tryAt: 30 * S })).toMatchObject({
      hold: { code: "slot" },
    });
    expect(yield* h.probe("c", "https://example.org/c", { tryAt: 30 * S })).toMatchObject({
      hold: { code: "slot" },
    });
  }),
);

it.effect("a step told its site is full is woken once the place it lost to goes unused", () =>
  Effect.gen(function* () {
    const h = yield* setupWith({ slots: { network: 1 } });
    const data = yield* lookedUp(h);
    yield* h.fetch("r1", "example.org", data);
    yield* h.call;
    yield* TestClock.adjust("1 minute");
    // The second of the two the site takes at once, still on its way to a slot.
    const lease = yield* h.pauseLease;
    const second = yield* Effect.forkChild(h.fetch("r2", "example.org", data));
    yield* Deferred.await(lease.entered);
    yield* TestClock.adjust("1 minute");
    const third = yield* h.fetch("r3", "example.org", data);
    expect(third).toMatchObject({ hold: { code: "pacing", params: { cap: true } } });
    h.keys.length = 0;
    yield* Deferred.succeed(lease.go, undefined);
    expect(yield* Fiber.join(second)).toMatchObject({ hold: { code: "slot" } });
    expect(woke(h.keys, third)).toBe(true);
  }),
);

// Bug: a third download waited "Spacing requests to YouTube" with no time
// while two others filled YouTube's cap, which reads as seconds: the cap's
// wait lifts only when one of the site's requests ends.
it.effect(
  "a download that as many as may run at once hold is told apart from one the pause holds, which alone says when it goes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const data = yield* lookedUp(h);
      yield* h.fetch("r1", "example.org", data);
      yield* h.call;
      const spaced = yield* h.fetch("r2", "example.org", data);
      expect(spaced).toMatchObject({
        hold: { code: "pacing", params: { site: "example.org", cap: false } },
      });
      expect((spaced as { hold: Hold }).hold.until).toBeGreaterThan(0);
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("r2", "example.org", data);
      yield* h.call;
      yield* TestClock.adjust("1 minute");
      const capped = yield* h.fetch("r3", "example.org", data);
      expect(capped).toMatchObject({
        hold: { code: "pacing", params: { site: "example.org", cap: true }, startNow: true },
      });
      expect((capped as { hold: Hold }).hold.until).toBeUndefined();
    }),
);

// Bug: with thousands of downloads waiting, one was always being offered when
// the site's turn came up, and took it from a Start now each time.
it.effect(
  "a turn that comes up while the queue offers a step isn't that step's, by the site's spacing, the account's or its hour",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      const end = (task: string) =>
        Effect.flatMap(h.call, (c) => h.finish(c, { ok: probed(`https://example.org/${task}`) }));
      // Chosen a while before the turn comes up, and offered that long after.
      const late = (task: string, turnIn: number) =>
        Effect.gen(function* () {
          yield* TestClock.adjust(turnIn - 500);
          const chosen = { at: yield* now };
          yield* TestClock.adjust(1_000);
          const offered = h.probe(task, `https://example.org/${task}`);
          expect(yield* Effect.provideService(offered, ChosenAt, chosen)).toMatchObject({
            _tag: "hold",
            hold: { code: "pacing", params: { cap: false } },
          });
          expect(yield* offered).toEqual({ _tag: "started" });
          yield* end(task);
        });
      yield* h.probe("a", "https://example.org/a");
      yield* end("a");
      yield* late("b", 1_000);
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("c", "https://example.org/c");
      yield* end("c");
      yield* late("d", 9_000);
      yield* fillHour(h.sql, "example.org", (yield* now) - 120);
      yield* h.restart;
      yield* late("e", 60 * 60_000);
    }),
);

// Bug: only look-ups were remembered over a restart, for an hour, so after Quit
// the next request went out within the pause a download had begun.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["the account's", true],
  ["the site's, which the person set once the download ran", false],
] as const)(
  "a pause that a download from the site itself began goes on after a restart, one of hours too: %s",
  ([, signedIn]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      if (signedIn) yield* signedInAt(h, "example.org");
      const data = yield* lookedUp(h);
      const account = (yield* h.sites.gate("example.org")).accounts[0]?.account;
      expect(account !== undefined).toBe(signedIn);
      const pause = h.sites.setLimits("example.org", account, { pause: 2 * 60 * 60_000 });
      if (signedIn) yield* pause;
      yield* TestClock.adjust("4 hours");
      expect(yield* h.fetch("a", "example.org", data)).toEqual({ _tag: "started" });
      yield* h.call;
      if (!signedIn) yield* pause;
      yield* TestClock.adjust("61 minutes");
      const next = Effect.suspend(() => h.probe("b", "https://example.org/b"));
      const before = yield* next;
      expect(before).toMatchObject({ _tag: "hold", hold: { code: "pacing" } });
      yield* h.restart;
      expect(yield* next).toEqual(before);
    }),
);

// Bug: the pause counted from a look-up's start alone, so a list's first file was
// looked up in the same second as the list's own last request.
it.effect(
  "an account's pause counts from the latest request of a look-up, and while a long list is read the account's others go between two of its requests, never with one, and never wait for its end",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* signedInAt(h, "example.org");
      const look = (task: string) => h.probe(task, `https://example.org/${task}`);
      const asks = (c: Call, n: number) => (c.report as ProbeReport).requests(n);
      expect(yield* look("list")).toEqual({ _tag: "started" });
      const list = yield* h.call;
      yield* asks(list, 1);
      yield* TestClock.adjust("10 seconds");
      yield* asks(list, 2);
      expect(yield* look("first")).toMatchObject({ _tag: "hold", hold: { code: "pacing" } });
      yield* h.finish(list, { ok: probed(list.link) });
      expect(yield* look("first")).toMatchObject({ hold: { code: "pacing", until: 19 * S } });

      yield* TestClock.adjust("1 minute");
      expect(yield* look("long")).toEqual({ _tag: "started" });
      const long = yield* h.call;
      const went: Array<string> = [];
      for (let n = 1; n <= 6; n++) {
        if (n > 1 && (yield* look("first"))._tag === "started") went.push(`before request ${n}`);
        yield* asks(long, n);
        if ((yield* look("first"))._tag === "started") went.push(`with request ${n}`);
        yield* TestClock.adjust("5 seconds");
        if ((yield* look("first"))._tag === "started") went.push("between two");
        if (went.length > 0) break;
        yield* TestClock.adjust("4 seconds");
      }
      expect(went).toEqual(["between two"]);
    }),
);

// Bug: the queue offers one of the steps a site's cap held once a request ends.
// Where that one got the spacing's time, or its account's hour, and was then
// paused, nothing woke the others.
it.effect(
  "a step a site's cap held is woken when the site's next request may start, whichever step was to make it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const data = yield* lookedUp(h);
      yield* h.fetch("r1", "example.org", data);
      const r1 = yield* h.call;
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("r2", "example.org", data);
      yield* h.call;
      const capped = yield* h.fetch("capped", "example.org", data);
      expect(capped).toMatchObject({ hold: { params: { cap: true } } });
      yield* h.finish(r1, { ok: [] });
      expect(yield* h.fetch("first", "example.org", data)).toMatchObject({
        hold: { params: { cap: false } },
      });
      const woken = yield* Effect.forkChild(Effect.timeoutOption(h.wakes(capped), "1 minute"), {
        startImmediately: true,
      });
      yield* TestClock.adjust("1 minute");
      expect(Option.isSome(yield* Fiber.join(woken))).toBe(true);
    }),
);

// Bug: with an account's hour used up, each end of a request offered its
// signed-in step first, and the signed-out ones the site's cap held were passed
// over, as if they waited for the account too.
it.effect("an account's full hour never keeps a signed-out step of its site waiting", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.otherSites({ pause: 1000 });
    yield* h.push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
    yield* fillHour(h.sql, "example.org", 0);
    yield* h.restart;
    yield* TestClock.adjust("1 minute");
    yield* h.probe("r1", "https://example.org/r1");
    const r1 = yield* h.call;
    yield* TestClock.adjust("1 minute");
    yield* h.probe("r2", "https://example.org/r2");
    yield* h.call;
    yield* TestClock.adjust("1 minute");
    const capped = yield* h.probe("capped", "https://example.org/capped");
    const offers = yield* Queue.unbounded<string>();
    const queue = yield* makeDispatcher(({ task }) =>
      Effect.gen(function* () {
        h.signInSettings.use = task === "in" ? "always" : "needed";
        const r = yield* h.probe(task, `https://example.org/${task}`);
        yield* Queue.offer(offers, `${task} ${r._tag}`);
        return r;
      }),
    );
    yield* queue.ready({ task: "in", kind: "probe", epoch: 1 }, { turn: "a", lane: "turn" });
    yield* queue.ready({ task: "out", kind: "probe", epoch: 1 }, { turn: "b", lane: "turn" });
    expect([yield* Queue.take(offers), yield* Queue.take(offers)]).toEqual(["in hold", "out hold"]);
    yield* h.finish(r1, { ok: probed("https://example.org/r1") });
    for (const key of (capped as { readonly hold: Hold }).hold.keys) yield* queue.wake(key);
    expect([yield* Queue.take(offers), yield* Queue.take(offers)]).toEqual([
      "in hold",
      "out started",
    ]);
  }),
);

// Bug: each of a site's turns asked it about every download waiting for it,
// though one could go: seconds of work a turn with thousands.
it.effect("a site's turn has the queue offer it a few of the downloads that wait, not all", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.otherSites({ pause: 1000 });
    let offers = 0;
    const queue = yield* makeDispatcher(({ task }) =>
      Effect.suspend(() => {
        offers++;
        return h.probe(task, `https://example.org/${task}`);
      }),
    );
    for (let i = 0; i < 40; i++)
      yield* queue.ready(
        { task: `${i}`, kind: "probe", epoch: 1 },
        { turn: "a", lane: "turn", order: i },
      );
    const went: Array<string> = [];
    const turn = Effect.gen(function* () {
      const c = yield* h.call;
      went.push(c.link);
      yield* h.finish(c, { ok: probed(c.link) });
      const before = offers;
      yield* TestClock.adjust("1 second");
      for (const key of h.keys.splice(0)) yield* queue.wake(key);
      yield* queue.caughtUp([], "1 minute");
      return offers - before;
    });
    yield* turn;
    for (let i = 0; i < 3; i++) expect(yield* turn).toBeLessThan(6);
    expect(went).toEqual([0, 1, 2, 3].map((i) => `https://example.org/${i}`));
  }),
);

// Bug: each second, each of 1,000 pasted links was asked again whether it may go,
// which took the core that second, so no download in line was ever asked.
it.effect(
  "while many pasted links of one site are looked up, the queue offers a few of them at each of its turns and at each end, not all, also with every place taken, and the next place goes to a download in line",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      let offers = 0;
      const queue = yield* makeDispatcher(
        ({ task }) =>
          Effect.suspend(() => {
            offers++;
            return task === "line"
              ? h.probe(task, "https://vimeo.com/76979871")
              : h.probe(task, `https://example.org/${task}`, { lookUp: true, extra: 3 });
          }),
        undefined,
        undefined,
        h.lines,
      );
      h.queued.by = queue;
      const probe = (task: string) => ({ task, kind: "probe", epoch: 1 }) as const;
      for (let order = 0; order < 40; order++)
        yield* queue.ready(probe(`${order}`), { turn: "paste", lane: "question", order });
      const during = (what: Effect.Effect<unknown>) =>
        Effect.gen(function* () {
          yield* queue.caughtUp([], "1 minute");
          const before = offers;
          yield* what;
          for (const key of h.keys.splice(0)) yield* queue.wake(key);
          yield* queue.caughtUp([], "1 minute");
          return offers - before;
        });
      const second = during(TestClock.adjust("1 second"));
      // Three run past the two places, so the last of five is in one.
      const going = [yield* h.call];
      for (let turn = 0; turn < 4; turn++) {
        expect(yield* second).toBeLessThan(6);
        going.push(yield* h.call);
      }
      for (let turn = 0; turn < 3; turn++) expect(yield* second).toBeLessThan(6);
      // The first of those left says what it waits for.
      const left = Array.from({ length: 40 }, (_, i) => queue.lastHold(probe(`${i}`))?.code);
      expect(left).toContain("slot");
      for (let turn = 0; turn < 3; turn++) {
        const c = going.pop()!;
        expect(yield* during(h.finish(c, { ok: probed(c.link) }))).toBeLessThan(6);
        going.push(yield* h.call);
        expect(yield* second).toBeLessThan(6);
      }
      yield* queue.ready(probe("line"), { turn: "line", lane: "turn", order: 0 });
      const c = going.pop()!;
      expect(yield* during(h.finish(c, { ok: probed(c.link) }))).toBeLessThan(6);
      expect((yield* h.call).link).toBe("https://vimeo.com/76979871");
    }),
);

// ARCHITECTURE.md, Waits, "Those who wait at a site for the same thing are one
// line": forty-three files at one site gave five, each a copy from when it asked.
it.effect(
  "every file that waits at a site for the same thing says the same, signed out and signed in, one a full slot holds too, while the site asks to slow down, while one tries, once it lets us in and after a restart, and none is offered again to learn it",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 1 } });
      yield* h.otherSites({ pause: 1000 });
      const dataOf = (task: string) =>
        Effect.gen(function* () {
          yield* h.probe(task, `https://example.org/${task}`);
          const { e } = yield* h.finish(yield* h.call, {
            ok: probed(`https://example.org/${task}`),
          });
          yield* TestClock.adjust("10 seconds");
          return (e as { value: Probed }).value.fetchData;
        });
      const signedOut = yield* dataOf("out");
      yield* signedInAt(h, "example.org");
      h.signInSettings.use = "always";
      const signedIn = yield* dataOf("in");
      const files = Array.from({ length: 24 }, (_, i) => `${i % 3 === 0 ? "in" : "out"}${i}`);
      const step = (task: string) => ({ task, epoch: 1, kind: "fetch" }) as const;
      const pressed = new Map<string, number>();
      let offers = 0;
      const makeQueue = Effect.gen(function* () {
        const queue = yield* makeDispatcher(
          ({ task }) =>
            Effect.suspend(() => {
              offers++;
              const tryAt = pressed.get(task);
              return h.fetch(
                task,
                "example.org",
                task.startsWith("in") ? signedIn : signedOut,
                tryAt === undefined ? {} : { tryAt },
              );
            }),
          undefined,
          undefined,
          h.lines,
        );
        h.queued.by = queue;
        for (const [order, task] of files.entries())
          yield* queue.ready(step(task), { turn: "a", lane: "turn", order });
        return queue;
      });
      let queue = yield* makeQueue;
      const settle = Effect.gen(function* () {
        for (let quiet = 0; quiet < 5; quiet++) {
          for (const k of h.keys.splice(0)) yield* queue.wake(k);
          yield* queue.caughtUp([], "1 minute");
        }
      });
      // What the files that wait say, one line for each thing said.
      const say = (which: "in" | "out") => [
        ...new Set(
          files
            .filter((f) => f.startsWith(which) && queue.isReady(step(f)))
            .map((f) => {
              const { code, params, since, until, tryNow } = queue.lastHold(step(f)) ?? {};
              return JSON.stringify({ code, params, since, until, tryNow });
            }),
        ),
      ];
      const code = (which: "in" | "out") => say(which).map((x) => (JSON.parse(x) as Hold).code);
      yield* settle;
      const first = yield* h.call;
      yield* TestClock.adjust("10 seconds");
      yield* settle;
      expect(code("out")).toContain("slot");

      const refused = failing({ _tag: "cooldown", on: "site", after: 600_000 });
      offers = 0;
      yield* h.finish(first, { error: refused });
      yield* settle;
      expect([code("out"), code("in")]).toEqual([["cooldown"], ["cooldown"]]);
      yield* TestClock.adjust("1 minute");
      yield* settle;
      expect([code("out"), code("in")]).toEqual([["cooldown"], ["cooldown"]]);
      expect(offers).toBeLessThan(6);

      const pressedAt = yield* h.stamp;
      const press = files.filter((f) => f.startsWith("out") && queue.isReady(step(f))).slice(4, 8);
      for (const f of press) pressed.set(f, pressedAt);
      for (const f of press)
        yield* queue.ready(step(f), { turn: "a", lane: "turn", order: files.indexOf(f) });
      yield* settle;
      const trial = yield* h.call;
      expect([code("out"), code("in")]).toEqual([["after_trial"], ["after_trial"]]);

      yield* h.finish(trial, { ok: [] });
      yield* settle;
      for (const c of [...code("out"), ...code("in")])
        expect([undefined, "pacing", "slot"]).toContain(c);
      yield* TestClock.adjust("10 seconds");
      yield* settle;

      yield* h.finish(yield* h.call, { error: refused });
      yield* settle;
      const before = [say("out"), say("in")];
      expect([code("out"), code("in")]).toEqual([["cooldown"], ["cooldown"]]);
      yield* h.restart;
      queue = yield* makeQueue;
      yield* settle;
      expect([say("out"), say("in")]).toEqual(before);
    }),
);

// Takes the only look-up slot, and each place beside it, by look-ups at other
// sites; the one that has the slot.  They report nothing, so Sites stops the
// first of them after two minutes.
const fillLookUps = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    const calls = [];
    for (const [n, link] of [
      "https://vimeo.com/76979871",
      "https://soundcloud.com/jo-music/tides",
      "http://fixture.test/item/other",
      "https://www.youtube.com/watch?v=dFx7mAdeUpZ",
    ].entries()) {
      yield* h.probe(`other${n}`, link);
      calls.push(yield* h.call);
    }
    return calls[0]!;
  });

// The queue with its look-ups, as the core wires both.
const queueOf = (h: Effect.Success<typeof setup>, links: { readonly [task: string]: string }) =>
  Effect.gen(function* () {
    const pressed = new Map<string, number>();
    const queue = yield* makeDispatcher(
      ({ task }) => {
        const tryAt = pressed.get(task);
        return h.probe(task, links[task]!, tryAt === undefined ? {} : { tryAt });
      },
      undefined,
      undefined,
      h.lines,
    );
    h.queued.by = queue;
    const step = (task: string) => h.step(task, "probe");
    const orders = new Map<string, number>();
    const turnOf = (task: string) => {
      const order = orders.get(task);
      return order === undefined ? { turn: task } : { turn: "list", order };
    };
    const settle = Effect.gen(function* () {
      for (let quiet = 0; quiet < 5; quiet++) {
        for (const k of h.keys.splice(0)) yield* queue.wake(k);
        yield* queue.caughtUp([], "1 minute");
      }
    });
    return {
      settle,
      // With `order`, as a list's entry; else on its own.
      add: (task: string, order?: number) =>
        Effect.andThen(
          Effect.suspend(() => {
            if (order !== undefined) orders.set(task, order);
            return queue.ready(step(task), { lane: "turn", ...turnOf(task) });
          }),
          settle,
        ),
      // Ended with a hold, it waits again, as its owner has it do.
      held: (task: string, { hold }: { readonly hold: Hold }) =>
        Effect.andThen(queue.ready(step(task), { lane: "turn", ...turnOf(task), hold }), settle),
      press: (task: string) =>
        Effect.gen(function* () {
          pressed.set(task, yield* h.stamp);
          yield* queue.ready(step(task), { turn: task, lane: "turn" });
          yield* settle;
        }),
      code: (task: string) => queue.lastHold(step(task))?.code,
    };
  });

// Bug: two look-ups as accounts, a minute or two each, held both slots, and a
// link pasted at a third site stood still for as long.
it.effect(
  "a link at a site where nothing is looked up starts beside full look-up slots, though more at the busy sites wait ahead of it, up to three such at once; no site runs more than the slots, nor waits for a free one while it runs fewer",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 2 } });
      yield* h.otherSites({ pause: 1000 });
      const links = {
        a1: "https://example.org/a1",
        a2: "https://example.org/a2",
        a3: "https://example.org/a3",
        b1: "https://vimeo.com/76979871",
        b2: "https://vimeo.com/56015672",
        c1: "https://soundcloud.com/jo-music/tides",
        c2: "https://soundcloud.com/jo-music/first-light",
        c3: "https://soundcloud.com/jo-music/low-water",
        d1: "http://fixture.test/item/d1",
        e1: "https://www.youtube.com/watch?v=dFx7mAdeUpZ",
      };
      const names = Object.keys(links);
      const nameOf = new Map(Object.entries(links).map(([name, link]) => [link, name]));
      const q = yield* queueOf(h, links);
      const running = new Map<string, Call>();
      const added = new Set<string>();
      const add = (name: string) =>
        Effect.andThen(
          q.add(name),
          Effect.sync(() => void added.add(name)),
        );
      // Those that left the line and haven't ended, once each has called its downloader.
      const began = Effect.gen(function* () {
        yield* TestClock.adjust("5 seconds");
        yield* q.settle;
        const left = [...added].filter((n) => !h.queued.by!.isReady(h.step(n, "probe")));
        while (left.some((n) => !running.has(n))) {
          const call = yield* h.call;
          running.set(nameOf.get(call.link) ?? call.link, call);
        }
        return [...running.keys()].toSorted();
      });
      const ends = (name: string) =>
        Effect.gen(function* () {
          const call = running.get(name)!;
          running.delete(name);
          added.delete(name);
          yield* h.finish(call, { ok: probed(call.link) });
        });
      // Alone, a site has the slots and no more.
      for (const n of ["a1", "a2", "a3"]) {
        yield* add(n);
        yield* began;
      }
      expect(yield* began).toEqual(["a1", "a2"]);
      for (const n of names.slice(3)) yield* add(n);
      expect(yield* began).toEqual(["a1", "a2", "b1", "c1", "d1"]);
      yield* ends("a1");
      expect(yield* began).toEqual(["a2", "a3", "b1", "c1", "d1"]);
      yield* ends("b1");
      expect(yield* began).toEqual(["a2", "a3", "b2", "c1", "d1"]);
      // A slot frees: a site with one beside the slots takes it.
      yield* ends("a2");
      expect(yield* began).toEqual(["a3", "b2", "c1", "c2", "d1"]);
      yield* ends("b2");
      expect(yield* began).toEqual(["a3", "c1", "c2", "d1", "e1"]);
      // Another frees, but that site has as many as there are slots.
      yield* ends("a3");
      expect(yield* began).toEqual(["c1", "c2", "d1", "e1"]);
    }),
);

// Bug: once the slot freed, each joined the line it had been in: the press was
// lost, and a proxy left behind held it until its closure ended.
it.effect(
  "a look-up that waits for a slot goes once one frees, though its site is closed, where a Try now let it past that or its closed route is left",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 1 } });
      yield* h.otherSites({ pause: 1000 });
      const site = (name: string) => `https://example.org/${name}`;
      const q = yield* queueOf(h, {
        a: site("a"),
        pressed: site("pressed"),
        waits: site("waits"),
        y: "https://vimeo.com/56015672",
      });
      const cooldown = failing({ _tag: "cooldown", on: "site", after: 600_000 });
      yield* q.add("a");
      yield* h.finish(yield* h.call, { error: cooldown });
      const x = yield* fillLookUps(h);
      yield* TestClock.adjust("5 seconds");
      yield* q.press("pressed");
      expect(q.code("pressed")).toBe("slot");
      yield* h.finish(x, { ok: probed(x.link) });
      yield* q.settle;
      const pressed = yield* h.call;
      expect(pressed.link).toBe(site("pressed"));
      yield* h.finish(pressed, { ok: probed(pressed.link) });
      yield* TestClock.adjust("5 seconds");
      yield* q.settle;

      h.set.route = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` };
      yield* q.add("y");
      const y = yield* h.call;
      yield* q.add("waits");
      expect(q.code("waits")).toBe("slot");
      // Start now's, which takes no slot, so none frees as it closes the site.
      yield* h.probe("b", site("b"), { extra: 3 });
      yield* h.finish(yield* h.call, { error: cooldown });
      // Its end is told before what the site said is made out, so it wakes no
      // one once the site is closed.
      h.keys.length = 0;
      yield* q.settle;
      expect(q.code("waits")).toBe("cooldown");
      h.set.route = { _tag: "direct" };
      yield* h.sites.routeChanged;
      yield* q.settle;
      expect(q.code("waits")).not.toBe("cooldown");
      yield* h.finish(y, { ok: probed(y.link) });
      yield* TestClock.adjust("5 seconds");
      yield* q.settle;
      expect((yield* h.call).link).toBe(site("waits"));
    }),
);

// Bug: each waited out the site's hours again, as if never pressed.
it.effect(
  "a Try now goes though the site's own limits hold it first: the next of several once the first is stopped at once, and one pressed while the site's places are taken once one frees",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9 } });
      yield* h.otherSites({ pause: 1000 });
      const link = (name: string) => `https://example.org/${name}`;
      const cooldown = failing({ _tag: "cooldown", on: "site", after: 600_000 });
      const q = yield* queueOf(h, Object.fromEntries(["a", "p1", "p2"].map((n) => [n, link(n)])));
      const later = Effect.andThen(TestClock.adjust("5 seconds"), q.settle);
      yield* q.add("a");
      yield* h.finish(yield* h.call, { error: cooldown });
      yield* later;
      yield* q.press("p1");
      yield* q.press("p2");
      expect((yield* h.call).link).toBe(link("p1"));
      expect(q.code("p2")).toBe("after_trial");
      yield* h.sites.stop(h.step("p1", "probe"));
      yield* q.settle;
      expect(q.code("p2")).toBe("pacing");
      yield* later;
      const p2 = yield* h.call;
      expect(p2.link).toBe(link("p2"));
      const { e } = yield* h.finish(p2, { ok: probed(p2.link) });
      const data = (e as { readonly value: Probed }).value.fetchData;

      yield* later;
      yield* h.fetch("b", "example.org", data);
      const b = yield* h.call;
      yield* later;
      yield* h.fetch("c", "example.org", data);
      yield* h.call;
      yield* later;
      yield* h.probe("d", link("d"));
      yield* h.finish(yield* h.call, { error: cooldown });
      yield* later;
      const tryAt = yield* h.stamp;
      const p3 = h.fetch("p3", "example.org", data, { tryAt });
      const held = yield* p3;
      expect(held).toMatchObject({ hold: { code: "pacing", params: { cap: true } } });
      const woken = yield* Effect.forkChild(h.wakes(held), { startImmediately: true });
      yield* h.finish(b, { ok: [] });
      yield* Fiber.join(woken);
      expect(yield* p3).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "an account its site told to stop while the person reset their sign-ins is still asked no more",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      h.signInSettings.use = "always";
      const signIn = (value: string) =>
        h.push("example.org", [{ name: "sid", value, domain: ".example.org", path: "/" }]);
      yield* signIn("one");
      yield* h.probe("a", "https://example.org/a");
      const a = yield* h.call;
      yield* h.finish(a, { ok: probed(a.link) });
      yield* TestClock.adjust("1 minute");
      yield* signIn("two");
      yield* h.probe("b", "https://example.org/b");
      const b = yield* h.call;
      yield* h.sites.forgetAccounts;
      yield* h.finish(b, {
        error: failing({ _tag: "cooldown", on: "account", after: 600_000 }),
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", "https://example.org/c")).toMatchObject({
        hold: { code: "cooldown" },
      });
    }),
);

it.effect(
  "a look-up in line for an account whose hour is full goes as soon as another account signs in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      h.signInSettings.use = "always";
      const signIn = (value: string) =>
        h.push("example.org", [{ name: "sid", value, domain: ".example.org", path: "/" }]);
      yield* signIn("one");
      yield* fillHour(h.sql, "example.org", 0);
      yield* h.restart;
      yield* TestClock.adjust("1 minute");
      const q = yield* queueOf(h, { a: "https://example.org/a" });
      yield* q.add("a");
      expect(q.code("a")).toBe("pacing");
      yield* signIn("two");
      yield* q.settle;
      expect((yield* h.call).link).toBe("https://example.org/a");
    }),
);

it.effect(
  "a site's gate says what closed it, until when and whether the site named the time, which download tries it, and how much of the account's hour is used, and never a proxy's address or password",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* fillHour(h.sql, "example.org", 0);
      yield* h.restart;
      const open = yield* h.sites.gate("example.org");
      expect(open).toMatchObject({
        waiting: 0,
        atOnce: { used: 0, most: 2 },
        connections: [{ route: "direct", current: true, lines: [] }],
      });
      expect(open.accounts).toMatchObject([{ hour: { used: 40, most: 40, own: 40 } }]);
      h.set.route = { _tag: "proxy", url: "http://me:hush@127.0.0.1:1" };
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      yield* TestClock.adjust("1 minute");
      yield* h.probe("b", "https://example.org/b", { tryAt: 30 * S });
      const gate = yield* h.sites.gate("example.org");
      expect(gate.connections).toMatchObject([
        { route: "proxy", current: true, closed: { why: "slow_down", named: true, tries: "b" } },
      ]);
      expect(Date.parse(gate.connections[0]!.closed!.until)).toBe(600_000);
      expect(JSON.stringify(gate)).not.toMatch(/hush|127\.0\.0\.1/);
      expect(h.sites.gates()).toEqual(["example.org"]);
    }),
);

it.effect(
  "a site's gate names the downloads in line there, the next first, and the next of each line",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      yield* h.probe("first", "https://example.org/first");
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "cooldown", on: "site", after: 600_000 }),
      });
      const q = yield* queueOf(h, {
        a: "https://example.org/a",
        b: "https://example.org/b",
        c: "https://example.org/c",
      });
      for (const task of ["a", "b", "c"]) yield* q.add(task);
      const gate = yield* h.sites.gate("example.org");
      expect(gate.inLine).toEqual({ count: 3, first: ["a", "b", "c"] });
      expect(gate.connections[0]!.lines).toMatchObject([
        { kind: "look_up", account: "anonymous", waiting: 3, next: "a", held: { by: "closed" } },
      ]);
    }),
);

// ARCHITECTURE.md, Waits, "Start now jumps the queue": it runs beside the
// queue's requests, never in their place.
it.effect(
  "a download Start now sends never takes a place among those that may run at once, sent while there is room or past them, and the queue's own get each place that frees",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9 } });
      const data = yield* lookedUp(h);
      const goes = (task: string, x: { readonly extra?: number } = {}) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          expect(yield* h.fetch(task, "example.org", data, x)).toEqual({ _tag: "started" });
          return yield* h.call;
        });
      yield* goes("now", { extra: 3 });
      const r1 = yield* goes("r1");
      yield* goes("r2");
      yield* goes("later", { extra: 3 });
      yield* TestClock.adjust("1 minute");
      const waits = { hold: { code: "pacing", params: { cap: true } } };
      expect(yield* h.fetch("b", "example.org", data)).toMatchObject(waits);
      yield* h.finish(r1, { ok: [] });
      expect(yield* h.fetch("b", "example.org", data)).toEqual({ _tag: "started" });
      // The third past them, and no more.
      yield* goes("third", { extra: 3 });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("fourth", "example.org", data, { extra: 3 })).toMatchObject(waits);
    }),
);

// Bug: with two long downloads filling YouTube's cap of 2, a pasted link's
// look-up waited "Spacing requests to YouTube" until one of them ended.  A
// person waits on a look-up's own probe, so it passes the cap as Start now
// does, within the same 3, but never the spacing (ARCHITECTURE.md, Waits,
// "Start now jumps the queue").
it.effect(
  "a look-up never waits for a place that downloads fill, a person's or a list's, while a download does",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 5 } });
      const data = yield* lookedUp(h);
      for (const task of ["t1", "t2"]) {
        yield* h.fetch(task, "example.org", data);
        yield* h.call;
        yield* TestClock.adjust("1 minute");
      }
      const full = { hold: { code: "pacing", params: { cap: true }, startNow: true } };
      expect(yield* h.fetch("t3", "example.org", data)).toMatchObject(full);
      expect(yield* h.probe("l", "https://example.org/l", { lookUp: true })).toEqual({
        _tag: "started",
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("q", "https://example.org/q")).toEqual({ _tag: "started" });
      expect(yield* h.fetch("t3", "example.org", data)).toMatchObject(full);
    }),
);

// Bug: a finished video waited in its work folder while its thumbnail,
// whose cover the pass embeds, waited under YouTube's cap that two long
// downloads filled.  A download's extras pass the cap as a look-up's probe
// does, never its spacing (ARCHITECTURE.md, Waits, "Start now jumps the
// queue").
it.effect(
  "subtitles and pictures go while downloads fill a site, 3 of them at once with a short pause of their own, which no look-up's pause lengthens",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 9 } });
      const data = yield* lookedUp(h);
      for (const task of ["t1", "t2"]) {
        yield* h.fetch(task, "example.org", data);
        yield* h.call;
        yield* TestClock.adjust("1 minute");
      }
      yield* h.probe("l", "https://example.org/l");
      yield* h.call;
      const extra = (task: string, request: "thumbnail" | "subtitles") =>
        h.fetch(task, "example.org", data, { request, role: "extra" });
      expect(yield* extra("a", "thumbnail")).toEqual({ _tag: "started" });
      const a = yield* h.call;
      expect(yield* extra("b", "subtitles")).toMatchObject({
        hold: { code: "pacing", params: { cap: false } },
      });
      yield* TestClock.adjust("2 seconds");
      expect(yield* extra("b", "subtitles")).toEqual({ _tag: "started" });
      yield* h.call;
      yield* TestClock.adjust("2 seconds");
      // Subtitles alone, as a download of its own.
      const alone = { request: "subtitles" } as const;
      expect(yield* h.fetch("c", "example.org", data, alone)).toEqual({ _tag: "started" });
      yield* h.call;
      yield* TestClock.adjust("2 seconds");
      // All three run still: one that ended would leave its place to the fourth.
      expect(yield* Queue.clear(h.ended)).toEqual([]);
      expect(yield* extra("d", "thumbnail")).toMatchObject({
        hold: { code: "pacing", params: { cap: true } },
      });
      yield* h.finish(a, { ok: [] });
      expect(yield* extra("d", "thumbnail")).toEqual({ _tag: "started" });
    }),
);

// Back in line reads it to send what Start now started back to its turn
// (ARCHITECTURE.md, Waits, "Start now jumps the queue").
it.effect(
  "says a step's attempt runs past the slots only while it runs, and only when Start now or the question lane sent it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      yield* h.probe("now", "https://example.org/now", { extra: 3 });
      const now = yield* h.call;
      yield* TestClock.adjust("1 second");
      yield* h.probe("turn", "https://example.org/turn");
      yield* h.call;
      expect(h.sites.runsPast(h.step("now", "probe"))).toBe(true);
      expect(h.sites.runsPast(h.step("turn", "probe"))).toBe(false);
      yield* h.finish(now, { ok: probed(now.link) });
      expect(h.sites.runsPast(h.step("now", "probe"))).toBe(false);
    }),
);

// Back in line moves what Start now started under the site's cap when
// there is room, and leaves it past when there is none (ARCHITECTURE.md,
// Waits, "Start now jumps the queue"); whether a slot has room is Host's
// (host.test.ts, "a lease past the slots moves into a slot …").
it.effect(
  "moves a step's attempt that runs past the slots into its turn, a download only while the site has room for one more at once, a look-up always, and its run's next downloader goes in its turn too, moved during the attempt or between two",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 4, network: 4 } });
      const data = yield* lookedUp(h);
      yield* h.fetch("now", "example.org", data, { extra: 3 });
      yield* h.call;
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("r1", "example.org", data);
      const r1 = yield* h.call;
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("r2", "example.org", data);
      yield* h.call;
      const now = h.step("now", "fetch");
      // The queue's own fill the site.
      expect(yield* h.sites.intoTurn(now)).toBe(false);
      expect(h.sites.runsPast(now)).toBe(true);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("lk", "https://example.org/lk", { extra: 3, lookUp: true });
      yield* h.call;
      expect(yield* h.sites.intoTurn(h.step("lk", "probe"))).toBe(true);
      expect(h.sites.runsPast(h.step("lk", "probe"))).toBe(false);
      yield* h.finish(r1, { ok: [] });
      expect(yield* h.sites.intoTurn(now)).toBe(true);
      expect(h.sites.runsPast(now)).toBe(false);
      // It holds the place r1 left: the queue's next download waits for it.
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("b", "example.org", data)).toMatchObject({
        hold: { code: "pacing", params: { cap: true } },
      });
      // Moved, its run's next attempt, at the ladder's next downloader,
      // goes in its turn as well.
      const l = yield* ladderSetup;
      const image = "https://someblog.tumblr.com/post/7123456789/a-slug";
      yield* l.probe("a", image, { extra: 3 });
      const g = yield* l.gdl;
      const a = l.step("a", "probe");
      expect(yield* l.sites.intoTurn(a)).toBe(true);
      yield* Deferred.fail(g.end, cannotRead);
      const ya = yield* l.ytd;
      expect(l.sites.runsPast(a)).toBe(false);
      // Moved between two attempts of its run, its next attempt goes in its
      // turn too.
      yield* TestClock.adjust("1 minute");
      const other = "https://someblog.tumblr.com/post/7123456790/b-slug";
      expect(yield* l.probe("b", other, { extra: 3 })).toEqual({ _tag: "started" });
      const gb = yield* l.gdl;
      const b = l.step("b", "probe");
      const between = yield* l.pauseNext;
      yield* Deferred.fail(gb.end, cannotRead);
      yield* Deferred.await(between.entered);
      expect(l.sites.runsPast(b)).toBe(false);
      expect(yield* l.sites.intoTurn(b)).toBe(true);
      yield* Deferred.succeed(between.go, undefined);
      const yb = yield* l.ytd;
      expect(l.sites.runsPast(b)).toBe(false);
      yield* l.finish(ya, { ok: probed(ya.link) });
      yield* l.finish(yb, { ok: probed(yb.link) });
      // Moved once its next attempt holds a lease past the slots, that
      // attempt still starts in its turn.
      yield* TestClock.adjust("1 minute");
      const third = "https://someblog.tumblr.com/post/7123456791/c-slug";
      expect(yield* l.probe("c", third, { extra: 3 })).toEqual({ _tag: "started" });
      const gc = yield* l.gdl;
      const c = l.step("c", "probe");
      const leased = yield* l.pauseLease;
      yield* Deferred.fail(gc.end, cannotRead);
      yield* Deferred.await(leased.entered);
      expect(yield* l.sites.intoTurn(c)).toBe(true);
      yield* Deferred.succeed(leased.go, undefined);
      yield* l.ytd;
      expect(l.sites.runsPast(c)).toBe(false);
    }),
);

// Bug: with one download slot, a video's thumbnail and subtitles waited out
// the next download's whole turn once its file was done, the row reading
// "Waiting for a free download slot".  An extra takes a look-up's slot, as a
// probe does, outside the speed limit's share; a subtitles-only task's
// subtitles are its download (ARCHITECTURE.md, Waits, "Each resource has
// slots of its own").
it.effect(
  "a video's thumbnail and subtitles never wait for the next download's slot, and take no share of the speed limit, while a subtitles-only download waits for one",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 1 }, speedLimit: 1_000_000 });
      yield* h.otherSites({ pause: 1000 });
      yield* h.probe("a", "https://example.org/a");
      const a = yield* h.call;
      const data = ((yield* h.finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
        .fetchData;
      yield* TestClock.adjust("1 second");
      yield* h.fetch("a", "example.org", data);
      yield* h.finish(yield* h.call, { ok: [] });
      yield* TestClock.adjust("1 second");
      yield* h.fetch("b", "example.org", data);
      yield* h.call;
      yield* TestClock.adjust("1 second");
      expect(
        yield* h.fetch("a", "example.org", data, { request: "thumbnail", role: "extra" }),
      ).toEqual({ _tag: "started" });
      const thumbnail = yield* h.call;
      expect(yield* thumbnail.run.rate.get).toBeUndefined();
      yield* h.finish(thumbnail, { ok: [] });
      yield* TestClock.adjust("1 second");
      expect(
        yield* h.fetch("a", "example.org", data, { request: "subtitles", role: "extra" }),
      ).toEqual({ _tag: "started" });
      const subtitles = yield* h.call;
      expect(yield* subtitles.run.rate.get).toBeUndefined();
      yield* h.finish(subtitles, { ok: [] });
      yield* TestClock.adjust("1 second");
      const only = yield* h.fetch("c", "example.org", data, { request: "subtitles" });
      expect(only._tag === "hold" && only.hold.keys).toContain("slot:network");
    }),
);

// A slow USB stick takes minutes for the last bytes of a large file.
it.effect(
  "a download that has all its bytes leaves its slot and its place at the site to the next one while its drive takes the last of them",
  () =>
    Effect.gen(function* () {
      // As many slots as the site takes requests at once.
      const h = yield* setupWith({ slots: { network: 2 } });
      yield* h.otherSites({ pause: 1000 });
      yield* h.probe("a", "https://example.org/a");
      const a = yield* h.call;
      const data = ((yield* h.finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
        .fetchData;
      const folder = (name: string) => {
        const to = path.join(h.dir, name);
        fs.mkdirSync(to);
        return { folder: to };
      };
      const { sync } = fileOps;
      const asked = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<"flushed">();
      fileOps.sync = (file) =>
        file.endsWith(".ended") ? (asked.resolve(), answer.promise) : sync(file);
      yield* Effect.gen(function* () {
        yield* TestClock.adjust("1 second");
        yield* h.fetch("a", "example.org", data, folder("a"));
        yield* Deferred.succeed((yield* h.call).end, []);
        yield* Effect.promise(() => asked.promise);
        for (const next of ["b", "c"]) {
          yield* TestClock.adjust("1 second");
          expect(yield* h.fetch(next, "example.org", data, folder(next))).toEqual({
            _tag: "started",
          });
          yield* h.call;
        }
        expect(yield* Queue.size(h.ended)).toBe(0);
        answer.resolve("flushed");
        expect(yield* h.end).toMatchObject({ task: "a", e: { _tag: "done" } });
        // Its end gives nothing back again.
        yield* TestClock.adjust("1 second");
        expect(yield* h.fetch("d", "example.org", data, folder("d"))).toMatchObject({
          _tag: "hold",
          hold: { code: "pacing", params: { cap: true } },
        });
      }).pipe(Effect.ensuring(Effect.sync(() => void (fileOps.sync = sync))));
    }),
);

it.effect(
  "a download is fetched at the lower of its own speed limit and its share of the speed limit, or at whichever there is",
  () =>
    Effect.gen(function* () {
      for (const [speedLimit, own, rate] of [
        [1_000_000, 300_000, 300_000],
        [1_000_000, 2_000_000, 1_000_000],
        [1_000_000, undefined, 1_000_000],
        [undefined, 300_000, 300_000],
      ] as const) {
        const h = yield* setupWith({
          slots: { network: 1 },
          ...(speedLimit === undefined ? {} : { speedLimit }),
        });
        yield* h.probe("a", "https://example.org/a");
        const a = yield* h.call;
        const data = ((yield* h.finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
          .fetchData;
        yield* TestClock.adjust("10 seconds");
        yield* h.fetch("a", "example.org", data, own === undefined ? {} : { speedLimit: own });
        const call = yield* h.call;
        expect(yield* call.run.rate.get, `${speedLimit} and ${own}`).toBe(rate);
        yield* h.finish(call, { ok: [] });
      }
    }),
);

it.effect(
  "a speed limit changed while its download runs reaches it in the slot it has, and one whose tool can't follow keeps what it began with, and says so, until it ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 1 } });
      yield* h.otherSites({ pause: 1000 });
      yield* h.probe("a", "https://example.org/a");
      const a = yield* h.call;
      const data = ((yield* h.finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
        .fetchData;
      let limit: number | undefined = 300_000;
      let told = 0;
      const speedLimit = {
        now: Effect.sync(() => limit),
        told: Effect.sync(() => void told++),
      };
      const changedTo = (to: number | undefined) =>
        Effect.suspend(() => {
          limit = to;
          return Effect.andThen(
            h.sites.speedLimitsChanged(new Set(["a"])),
            TestClock.adjust("2 seconds"),
          );
        });
      const later = () => h.sites.limitedLater(h.step("a", "fetch"));

      yield* TestClock.adjust("10 seconds");
      yield* h.fetch("a", "example.org", data, { speedLimit });
      const follows = yield* h.call;
      yield* follows.report.used!({ bytes: 300_000, waited: true });
      for (const to of [100_000, undefined, 50_000]) {
        yield* changedTo(to);
        expect(yield* follows.run.rate.get).toBe(to);
        expect(later()).toBe(false);
      }
      expect(told).toBe(0);
      expect(yield* Deferred.isDone(follows.closed)).toBe(false);
      expect((yield* h.finish(follows, { ok: [] })).e._tag).toBe("done");

      yield* TestClock.adjust("10 seconds");
      yield* h.fetch("a", "example.org", data, { speedLimit });
      const silent = yield* h.call;
      expect(yield* silent.run.rate.get).toBe(50_000);
      yield* changedTo(100_000);
      // Its tool may only be starting still.
      expect([later(), told]).toEqual([false, 0]);
      yield* TestClock.adjust("10 seconds");
      expect([later(), told]).toEqual([true, 1]);
      yield* changedTo(50_000);
      expect([later(), told]).toEqual([false, 2]);
      yield* changedTo(undefined);
      yield* h.finish(silent, { ok: [] });
      expect(later()).toBe(false);
    }),
);

// A downloader's total covers the picks it fetches in one run: Tasks forgets
// it once a run fetches others, so it isn't read as the next run's.
it.effect("forgets a fetch's size until its next run says one", () =>
  Effect.gen(function* () {
    const { sites, probe, fetch, call, finish, step, otherSites } = yield* setup;
    yield* otherSites({ pause: 1000 });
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
    sites.forgetRun(fetchStep);
    expect(sites.sizeOf(fetchStep)).toBeUndefined();
    yield* TestClock.adjust("1 second");
    yield* fetch("f", "example.org", data);
    const second = yield* call;
    yield* second.report.progress({ done: 2, total: 10, unit: "bytes" });
    expect(sites.sizeOf(fetchStep)).toEqual({ bytes: 10 });
  }),
);

// Bug: a download never said how long was left, in its row, its details or the CLI: only a
// conversion's progress said when it should end.
it.effect(
  "a running fetch says when it should end at its speed, and nothing of it while its size or its speed isn't known or would take years, or once it is stopped",
  () =>
    Effect.gen(function* () {
      const { sites, probe, fetch, call, finish, step, otherSites } = yield* setup;
      yield* otherSites({ pause: 1000 });
      yield* probe("a", "https://example.org/a");
      const a = yield* call;
      const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
        .fetchData;
      const fetchStep = step("f", "fetch");
      yield* TestClock.adjust("1 second");
      yield* fetch("f", "example.org", data);
      const { report } = yield* call;
      const eta = () => sites.progressOf(fetchStep)?.eta;
      yield* report.progress({ done: 10, unit: "bytes", rate: 5 });
      expect(eta()).toBeUndefined();
      yield* report.progress({ done: 10, total: 110, unit: "bytes" });
      expect(eta()).toBeUndefined();
      // Bug: a time past the year 9999, which the contract refuses, stopped the lists.
      yield* report.progress({ done: 10, total: 1e10, unit: "bytes", rate: 0.03 });
      expect(eta()).toBeUndefined();
      yield* report.progress({ done: 10, total: 110, unit: "bytes", rate: 5 });
      const at = yield* Clock.currentTimeMillis;
      expect(Date.parse(eta()!)).toBe(at + 20_000);
      yield* sites.stop(fetchStep);
      expect(eta()).toBeUndefined();
    }),
);

// Bug: a paused download showed no bytes, in its row and in the queue's
// figure, though its partial file held them: its attempt's progress went
// with the attempt.
it.effect(
  "keeps a stopped fetch's bytes, without its speed, until its next attempt passes them, the step or its task ends, or Tasks forgets them for a run of other picks",
  () =>
    Effect.gen(function* () {
      const { sites, probe, fetch, call, finish, step, otherSites } = yield* setup;
      yield* otherSites({ pause: 1000 });
      yield* probe("a", "https://example.org/a");
      const a = yield* call;
      const data = ((yield* finish(a, { ok: probed(a.link) })).e as { value: Probed }).value
        .fetchData;
      const fetchStep = step("f", "fetch");
      yield* TestClock.adjust("1 second");
      yield* fetch("f", "example.org", data);
      const first = yield* call;
      yield* first.report.progress({ done: 17, total: 57, unit: "bytes", rate: 5 });
      yield* sites.stop(fetchStep);
      expect(sites.progressOf(fetchStep)).toEqual({ done: 17, total: 57, unit: "bytes" });
      yield* TestClock.adjust("1 second");
      yield* fetch("f", "example.org", data);
      const second = yield* call;
      expect(sites.progressOf(fetchStep)).toEqual({ done: 17, total: 57, unit: "bytes" });
      // It goes on from earlier, as HLS does from its last whole piece
      // (a download paused at 13 MB once read 8.2 MB when resumed).
      yield* second.report.progress({ done: 12, total: 57, unit: "bytes", rate: 4 });
      expect(sites.progressOf(fetchStep)).toMatchObject({
        done: 17,
        total: 57,
        unit: "bytes",
        rate: 4,
      });
      yield* second.report.progress({ done: 20, total: 57, unit: "bytes", rate: 4 });
      const { eta: _, ...said } = sites.progressOf(fetchStep)!;
      expect(said).toEqual({ done: 20, total: 57, unit: "bytes", rate: 4 });
      // A total below what it had says the file is another: its own figure.
      yield* second.report.progress({ done: 5, total: 15, unit: "bytes" });
      expect(sites.progressOf(fetchStep)).toEqual({ done: 5, total: 15, unit: "bytes" });
      // One that starts over fetches it all again: in the attempt that finds
      // the file changed, and from an attempt's first bytes.
      yield* second.report.progress({ done: 15, total: 15, unit: "bytes" });
      yield* second.report.progress({ done: 6, total: 15, unit: "bytes" });
      expect(sites.progressOf(fetchStep)).toMatchObject({ done: 6, total: 15 });
      yield* sites.stop(fetchStep);
      yield* TestClock.adjust("1 second");
      yield* fetch("f", "example.org", data);
      const again = yield* call;
      yield* again.report.progress({ done: 1, total: 15, unit: "bytes" });
      expect(sites.progressOf(fetchStep)).toMatchObject({ done: 1, total: 15 });
      yield* finish(again, { ok: [] });
      expect(sites.progressOf(fetchStep)).toBeUndefined();
      // A task that ends stopped, as one cancelled while paused, leaves none.
      const other = step("g", "fetch");
      yield* TestClock.adjust("1 second");
      yield* fetch("g", "example.org", data);
      yield* (yield* call).report.progress({ done: 3, total: 57, unit: "bytes" });
      yield* sites.stop(other);
      expect(sites.progressOf(other)).toEqual({ done: 3, total: 57, unit: "bytes" });
      yield* sites.taskEnded("g");
      expect(sites.progressOf(other)).toBeUndefined();
      // Tasks forgets them for a run that fetches other picks.
      const third = step("k", "fetch");
      yield* TestClock.adjust("1 second");
      yield* fetch("k", "example.org", data);
      yield* (yield* call).report.progress({ done: 4, total: 57, unit: "bytes" });
      yield* sites.stop(third);
      sites.forgetRun(third);
      expect(sites.progressOf(third)).toBeUndefined();
    }),
);

// Bug: an attempt that couldn't set up, here for a data folder it can't
// write, kept its slot and its unit of the site's request cap until the
// next start, so enough of them held the site on pacing for good.
it.effect("an attempt that can't set up ends failed and gives back what it took", () =>
  Effect.gen(function* () {
    const { dir, probe, call, end, otherSites } = yield* setup;
    yield* otherSites({ pause: 1000 });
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
const video = { site: "fixture", id: "video" };
const categories = ["sponsor", "selfpromo"];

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
      // As SponsorBlock answers a hash's start: every video that shares it.
      body: [
        {
          videoID: "another",
          segments: [
            { segment: [1, 9], category: "sponsor", actionType: "skip", videoDuration: 300 },
          ],
        },
        {
          videoID: video.id,
          segments: [
            { segment: [10, 20], category: "sponsor", actionType: "skip", videoDuration: 300.4 },
            { segment: [30, 40], category: "sponsor", actionType: "skip", videoDuration: 290 },
            { segment: [50, 150], category: "sponsor", actionType: "skip", videoDuration: 296 },
            { segment: [160, 165], category: "sponsor", actionType: "skip", videoDuration: 296 },
            { segment: [170, 175], category: "sponsor", actionType: "skip", videoDuration: 0 },
            { segment: [0, 0], category: "sponsor", actionType: "skip", videoDuration: 300 },
          ],
        },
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

it.effect(
  "a video's segments are asked for on the route to SponsorBlock's own address, while the proxy of every other is down",
  () =>
    Effect.gen(function* () {
      const { sites, set, step, onEnd, end } = yield* setup;
      const api = yield* proxiedSite;
      set.route = { _tag: "proxy", url: "", computer: true };
      set.routeOf = (link) => (new URL(link).host === "fixture.test" ? api.route : undefined);
      api.answers.push({ status: 200, body: [] });
      yield* sites.segments(step("v", "fetch"), video, categories, onEnd("v"));
      expect(yield* end).toMatchObject({ task: "v", e: { _tag: "done" } });
      expect(api.asked).toHaveLength(1);
    }),
);

// A record of lrclib.net's, as its API gives one (https://lrclib.net/docs);
// hand-written, its song and words made up.
const aSong = { title: "A Song", artist: "Someone, Other", first: "Someone", seconds: 200.4 };
const songRecord = {
  id: 7,
  trackName: "A song",
  artistName: "Someone",
  albumName: "An Album",
  duration: 201,
  instrumental: false,
  plainLyrics: "A made-up line",
  syncedLyrics: "[00:01.00] A made-up line",
};
it.effect(
  "a song's lyrics are asked for by its title, artist and length alone, then by its first artist",
  () =>
    Effect.gen(function* () {
      const { sites, set, step, onEnd, end } = yield* setup;
      const api = yield* proxiedSite;
      set.route = api.route;
      api.answers.push({ status: 404 }, { status: 200, body: songRecord });
      // On the real clock, for the pause between the two requests.
      yield* TestClock.withLive(
        sites.lyrics(step("s", "fetch"), "fixture", Effect.succeed(aSong), false, onEnd("s")),
      );
      expect((yield* end).e).toEqual({
        _tag: "done",
        value: { state: "timed", id: 7, text: "[00:01.00] A made-up line\n" },
      });
      expect(
        api.asked.map((u) => Object.fromEntries(new URL(u, "http://fixture.test").searchParams)),
      ).toEqual([
        { track_name: "A Song", artist_name: "Someone, Other", duration: "200" },
        { track_name: "A Song", artist_name: "Someone", duration: "200" },
      ]);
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

it.effect(
  "a song waits two minutes at most for the words its own site serves, and never for a sign-in there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      h.signInSettings.use = "always";
      const cookie = { name: "sid", value: "v", domain: ".example.org", path: "/" };
      yield* h.push("example.org", [cookie]);
      const link = "https://example.org/song/1";
      yield* h.probe("p", link);
      const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      expect(data.identity).toBe("signed_in");
      const words = (task: string) => {
        const at = h.step(task, "fetch");
        return h.sites.lyricsServed(at, h.onEnd(task), (ended) =>
          // Older than its site's links last, as after a long pause.
          h.sites.fetch(
            at,
            "example.org",
            { ...data, staleAt: new Date(0).toISOString() },
            [],
            h.dir,
            ended,
            0,
            undefined,
            { request: "subtitles", role: "extra", stale: true },
          ),
        );
      };
      const none = { _tag: "done", value: [] };
      // Paused after one that failed, its two minutes start over.
      const fails = failing({ _tag: "backoff" });
      yield* TestClock.adjust("1 hour");
      yield* words("paused");
      expect((yield* h.finish(yield* h.call, { error: fails })).e).toMatchObject({ _tag: "hold" });
      yield* TestClock.adjust("1 hour");
      yield* words("paused");
      expect((yield* h.finish(yield* h.call, { error: fails })).e).toMatchObject({ _tag: "hold" });
      yield* TestClock.adjust("1 hour");
      yield* words("s");
      const limited = failing({ _tag: "cooldown", on: "site", after: 3_600_000 });
      expect(yield* h.finish(yield* h.call, { error: limited })).toMatchObject({
        e: { _tag: "hold", hold: { code: "cooldown", until: (180 + 2) * 60 * S } },
      });
      yield* TestClock.adjust("2 minutes");
      expect(yield* words("s")).toEqual({ _tag: "ended" });
      expect((yield* h.end).e).toEqual(none);
      yield* h.push("example.org", []);
      expect(yield* words("w")).toEqual({ _tag: "ended" });
      expect((yield* h.end).e).toEqual(none);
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

// A live stream's offer is a watch's alone: any other probe of it fails,
// so a kept one would let a paste download what no paste may.
it.effect(
  "a watching probe gets a live stream's live offer, which answers no later probe: a paste's asks the site and fails, a watch's asks again, and its data never fetches",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf([fixtureSite.live("one")]);
      const { set, probe, fetch, end } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      expect(yield* probe("a", fixtureSite.link("one"), { watching: true })).toEqual({
        _tag: "started",
      });
      const watched = yield* end;
      expect(watched).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(watched.e).toMatchObject({ value: { offer: { live: "live" } } });
      expect(yield* probe("b", fixtureSite.link("one"))).toEqual({ _tag: "started" });
      expect(yield* end).toMatchObject({
        task: "b",
        e: { _tag: "failed", failure: { code: "live_not_supported_yet" } },
      });
      expect(yield* probe("c", fixtureSite.link("one"), { watching: true })).toEqual({
        _tag: "started",
      });
      expect(yield* end).toMatchObject({ task: "c", e: { _tag: "done" } });
      expect(asked(site, "one")).toBe(3);
      yield* fetch("d", "fixture", (watched.e as { value: Probed }).value.fetchData);
      expect(yield* end).toMatchObject({
        task: "d",
        e: { _tag: "failed", failure: { code: "live_not_supported_yet" } },
      });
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
// nothing of, is that downloader's answer, which leaves the others their
// turns, and the sign-in its own where the page was empty; where none of them
// reads it, the failure says what was found, the files left out named.
it.effect(
  "a post with no file, or only files its downloader can make nothing of, that no sign-in reads either fails saying so, naming them and how many, with no sign-in asked for files it was shown",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const shown = { names: "c.psd", count: 1 };
      yield* h.probe("c", "https://example.org/c");
      expect(
        yield* h.finish(yield* h.call, {
          error: {
            _tag: "engine_error",
            code: "files_unsupported",
            class: { _tag: "downloader", why: "nothing" },
            params: shown,
          },
        }),
      ).toMatchObject({
        e: { _tag: "failed", failure: { code: "files_unsupported", params: shown } },
      });
      yield* TestClock.adjust("1 minute"); // past the site's spacing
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

// yt-dlp 2026.12.12 names a Space's or a broadcast's answer by the link it was
// asked (`webpage_url`; twitter.py's TwitterSpacesIE and TwitterBroadcastIE,
// ids from their tests), and its Space link is still twitter.com's.
it.effect("an X Space or broadcast is looked up, as one item at x.com and at twitter.com", () =>
  Effect.gen(function* () {
    const { probe, call, finish } = yield* setupWith(undefined, (calls) => [
      { ...fake(calls), id: "yt-dlp", claims: () => "catch_all" },
    ]);
    for (const id of ["spaces/1OwxWwQOPlNxQ", "broadcasts/1yNGaQLWpejGj"]) {
      const item = { site: "x", id };
      yield* probe(id, `https://x.com/i/${id}`);
      const ok = probed(`https://twitter.com/i/${id}`);
      expect(yield* finish(yield* call, { ok })).toMatchObject({
        e: { _tag: "done", value: { item } },
      });
      expect(names(`https://x.com/i/${id}?s=20`).item).toEqual(item);
      yield* TestClock.adjust("1 minute"); // past the site's spacing
    }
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

it.effect(
  "an answer with nothing in it names the downloader the system refused before it and answers no other look-up; one with something in it does neither",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const refused = {
        _tag: "spawn_error",
        tool: "gallery-dl",
        reason: "gallery-dl.exe won't run (UNKNOWN)",
        refused: true,
      } as DownloaderError;
      const read = (task: string, link: string, ok: Probe) =>
        Effect.gen(function* () {
          yield* h.probe(task, link);
          yield* Deferred.fail((yield* h.gdl).end, refused);
          const end = yield* h.finish(yield* h.ytd, { ok });
          yield* TestClock.adjust("1 minute");
          return (end as { e: { value: Probed } }).e.value.offer.toolRefused;
        });
      const empty = "https://example.org/a.jpg";
      const named = { code: "tool_refused", params: { tool: "gallery-dl" } };
      expect(yield* read("a", empty, probed(empty))).toMatchObject(named);
      // The same link again: gallery-dl has its turn anew.
      expect(yield* read("b", empty, probed(empty))).toMatchObject(named);
      const video = "https://example.org/video";
      const one = probed(video) as Extract<Probe, { _tag: "probed" }>;
      const offer = { ...one.probed.offer, parts: [{ id: "p", kind: "picture" as const }] };
      const whole: Probe = { ...one, probed: { ...one.probed, offer } };
      expect(yield* read("c", video, whole)).toBeUndefined();
      // Kept, so the next look-up of it asks nobody.
      expect(yield* h.probe("d", video)).toEqual({ _tag: "ended" });
    }),
);

// Bug: a gallery-dl Windows refused ended the look-up of every link no site
// rule routes, though yt-dlp could read it.
it.effect(
  "a downloader the system refuses to run leaves the link to the next one, and is the failure only where the site itself said nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* ladderSetup;
      const refused = {
        _tag: "spawn_error",
        tool: "gallery-dl",
        reason: "gallery-dl.exe won't run (UNKNOWN)",
        refused: true,
      } as DownloaderError;
      const ends = (task: string, how: Parameters<typeof h.finish>[1]) =>
        Effect.gen(function* () {
          yield* h.probe(task, `https://example.org/${task}`);
          yield* Deferred.fail((yield* h.gdl).end, refused);
          const end = yield* h.finish(yield* h.ytd, how);
          yield* TestClock.adjust("1 minute");
          return end;
        });
      expect(servedBy(yield* ends("a", { ok: probed("https://example.org/a") }))).toBe("yt-dlp");
      expect(yield* ends("b", { error: cannotRead })).toMatchObject({
        e: { _tag: "failed", failure: { code: "tool_refused", params: { tool: "gallery-dl" } } },
      });
      const answered = { ...failing({ _tag: "downloader", why: "answered" }), said: "Not here." };
      expect(yield* ends("c", { error: answered as DownloaderError })).toMatchObject({
        e: { _tag: "failed", failure: { code: "site_answered" } },
      });
      // Offered again after a wait, it goes on at the next, never at the
      // refused one, whose start Windows shows a message for.
      const waits = yield* ends("d", { error: failing({ _tag: "backoff" }) });
      yield* TestClock.adjust("10 minutes");
      yield* h.probe("d", "https://example.org/d");
      expect(waits).toMatchObject({ e: { _tag: "hold" } });
      expect(servedBy(yield* h.finish(yield* h.ytd, { ok: probed("https://example.org/d") }))).toBe(
        "yt-dlp",
      );
      expect(yield* h.asked[0]).toBe(0);
      // Nor when a look-up's limits stopped the next one, until a Try now.
      const slow = { error: failing({ _tag: "downloader", why: "too_slow" }) };
      yield* TestClock.adjust("1 minute");
      expect(yield* ends("e", slow)).toMatchObject(backedOff("e"));
      yield* TestClock.adjust("10 minutes");
      expect(yield* h.probe("e", "https://example.org/e")).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.ytd, slow);
      expect(yield* h.asked[0]).toBe(0);
      yield* TestClock.adjust("10 minutes");
      const tryAt = yield* h.stamp;
      yield* h.probe("e", "https://example.org/e", { tryAt });
      expect(servedBy(yield* h.finish(yield* h.gdl, { ok: probed("https://example.org/e") }))).toBe(
        "gallery-dl",
      );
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
    }>`SELECT count(*) AS n FROM sites_starts`;
    expect(starts[0]!.n).toBe(1);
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
    const setUp = yield* handOffSetup;
    // As a pasted link's task probes: with a walk, for the list the link may
    // turn out to be.
    const h = {
      ...setUp,
      probe: (task: string, link: string, x: { readonly watching?: true } = {}) =>
        setUp.probe(task, link, { walk: walkOf([]).walk, ...x }),
    };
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

// Bug: such a download went on waiting for a sign-in nobody asked for.
it.effect(
  "a fetch whose item was looked up signed in, by choice or for a better file, goes back to a signed-out look-up, once, when the sign-in is gone and not asked for, but waits for one where signed-in downloads are chosen",
  () =>
    Effect.gen(function* () {
      const { h, ig } = yield* betterAt("better");
      const signedIn = (task: string, link: string) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("10 minutes");
          expect(yield* h.probe(task, link)).toEqual({ _tag: "started" });
          return yield* h.finish(yield* h.gdl, { ok: probed(link) });
        });
      const better = yield* signedIn("a", ig);
      const dataOf = (x: typeof better) => (x.e as { value: Probed }).value.fetchData;
      h.signInSettings.use = "always";
      const chosen = yield* signedIn("b", "https://www.instagram.com/p/C0deX_2/");
      yield* h.push("instagram", []);
      yield* TestClock.adjust("10 minutes");
      expect(yield* h.fetch("b", "instagram", dataOf(chosen))).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in" },
      });
      h.signInSettings.use = "better";
      for (const [task, x] of [
        ["a", better],
        ["b", chosen],
      ] as const) {
        expect(dataOf(x).identity).toBe("signed_in");
        expect(yield* h.fetch(task, "instagram", dataOf(x))).toEqual({ _tag: "ended" });
        expect(yield* h.end).toMatchObject({ e: { _tag: "reprobe" } });
        // Looked up signed in again, as on another site's page that embeds
        // it, it waits: each look-up more would spend the account.
        expect(yield* h.fetch(task, "instagram", dataOf(x))).toMatchObject({
          _tag: "hold",
          hold: { code: "sign_in" },
        });
      }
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
  "with Also for a better file chosen, an entry a list looks up, a download it added and a video opened to watch keep their signed-out offer, with the account untouched",
  () =>
    Effect.gen(function* () {
      const { h } = yield* betterAt("better");
      for (const [n, on, more] of [
        [1, { on: "entry" }, {}],
        [2, {}, { fromList: "walk" }],
      ] as const) {
        const link = `https://www.instagram.com/p/C0deX_${n}/`;
        yield* TestClock.adjust("10 minutes");
        yield* h.sites.probe(
          { task: `list${n}`, epoch: 1, kind: "probe", ...on },
          { link, ...more },
          h.onEnd(`list${n}`),
          0,
          undefined,
        );
        expect(yield* h.finish(yield* h.ytd, { ok: lesser(link) })).toMatchObject({
          e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
        });
      }
      yield* TestClock.adjust("10 minutes");
      const opened = "https://www.instagram.com/p/C0deX_3/";
      yield* h.probe("watch", opened, { watching: true });
      expect(yield* h.finish(yield* h.ytd, { ok: lesser(opened) })).toMatchObject({
        e: { _tag: "done", value: { offer: { signedInGives: ["quality"] } } },
      });
      expect(yield* h.gdlAsked).toBe(0);
    }),
);

it.effect(
  "a link looked up signed out goes on signed in when it is pasted again after Also for a better file was chosen",
  () =>
    Effect.gen(function* () {
      const { h, ig } = yield* betterAt("needed");
      h.signInSettings.use = "better";
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("b", ig)).toEqual({ _tag: "started" });
      const call = yield* h.gdl;
      expect(call.run.cookies).toBeDefined();
      expect(call.walk).toBeDefined();
      expect(yield* h.finish(call, { ok: probed(ig) })).toMatchObject({
        task: "b",
        e: { _tag: "done", value: { fetchData: { identity: "signed_in" } } },
      });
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

// What the site told the downloader is the clearest why a person gets: the
// turn keeps it, a site's text, so it leaves out secrets it may carry and
// is cut short.
it.effect(
  "a turn turned away keeps what its downloader said, without its secrets and cut to 300 characters, across a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const reddit = "https://www.reddit.com/r/pics/comments/abc123/a_title/";
      expect(yield* h.probe("a", reddit)).toEqual({ _tag: "started" });
      // Modeled on gallery-dl's line for Reddit's block page (2026-11-29),
      // with a signed link and padding added.
      const words = `You've been blocked by network security. See https://www.reddit.com/b?token=s3cr3t&x=1 ${"🚫".repeat(400)}`;
      yield* h.finish(yield* h.gdl, {
        error: {
          _tag: "engine_error",
          code: "sign_in",
          class: { _tag: "downloader", why: "turned_away" },
          said: words,
        },
      });
      yield* h.restart;
      yield* TestClock.adjust("1 minute");
      const hold = (yield* h.probe("a", reddit)) as {
        hold: { params: { tried: ReadonlyArray<{ said?: string }> } };
      };
      const said = hold.hold.params.tried[0]?.said ?? "";
      expect(
        said.startsWith(
          "You've been blocked by network security. See https://www.reddit.com/b?token=",
        ),
      ).toBe(true);
      expect(said).not.toContain("s3cr3t");
      expect([...said]).toHaveLength(300);
      expect(said.isWellFormed()).toBe(true);
      expect(said.endsWith("…")).toBe(true);
    }),
);

// gallery-dl's Tumblr key is shared by everyone who uses it, and Tumblr stops
// answering it most days: that spent allowance is gallery-dl's, never the
// site's, so yt-dlp, which reads Tumblr's video and audio posts, goes on at
// once while the key is spent.
const spent = (until: string) => failing({ _tag: "downloader", why: "allowance", until } as never);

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

it.effect(
  "what a downloader says of a search it can't read stays out of the log, since it names what the person typed, while the log still says which downloader failed and how",
  () => {
    const logs: Array<string> = [];
    return Effect.gen(function* () {
      // One a site's rule names, and a page that only looks like a search.
      for (const search of [
        "https://www.youtube.com/results?search_query=my+secret+song",
        "https://vimeo.com/search?q=my+secret+song",
      ]) {
        const h = yield* ladderSetup;
        expect(yield* h.probe("a", search)).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.ytd, {
          error: {
            _tag: "engine_error",
            code: "unparsed",
            class: { _tag: "downloader", why: "unreadable" },
            raw: `ERROR: My secret song: no results at ${search}`,
          },
        });
      }
      expect(logs.filter((l) => l.includes("yt-dlp: unparsed"))).toHaveLength(2);
      expect(logs.join("\n")).not.toMatch(/secret/i);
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
            code: "turned_away",
            params: {
              tried: [{ engine: "gallery-dl", identity: "anonymous", answer: "bot_check" }],
            },
          },
        },
      });
    }),
);

// Two downloaders with tools, gallery-dl before yt-dlp: `setUp` says each
// tool's version, none while a newer one is being set up.
const toolSetup = Effect.gen(function* () {
  const setUp: Record<string, string | undefined> = { "gallery-dl": "1", "yt-dlp": "1" };
  const refOf = (tool: ToolRef["tool"]): ToolRef | undefined => {
    const version = setUp[tool];
    return version === undefined ? undefined : { tool, version, dir: "/tools", files: {} };
  };
  // How many looks for a newer tools list were asked for.
  const looks = { n: 0 };
  // When Host last looked for one, next does, and whether it does now.
  const look: { last?: number; next?: number; now: boolean } = { now: false };
  const gdl = yield* Queue.unbounded<Call>();
  const ytd = yield* Queue.unbounded<Call>();
  const engine = (
    id: "gallery-dl" | "yt-dlp",
    calls: Queue.Queue<Call>,
    claims: Downloader["claims"],
  ): Downloader => ({
    ...fake(calls),
    id,
    claims,
    tools: { probe: [id], fetch: [] },
  });
  const h = yield* setupWith(
    undefined,
    // gallery-dl has no turn at the site's clips.
    [
      engine("gallery-dl", gdl, (link) => (link.includes("/clip/") ? "no" : "maybe")),
      engine("yt-dlp", ytd, () => "catch_all"),
    ],
    undefined,
    {
      ensureTool: (tool) =>
        Effect.sync((): Readied => ({
          _tag: "ready",
          ref: refOf(tool) ?? { tool, version: "old", dir: "/tools", files: {} },
        })),
      versionSetUp: (tool) => Effect.sync(() => refOf(tool)?.version),
      lookForNewerTools: Effect.sync(() => void looks.n++),
      toolLooks: () => ({ last: look.last, next: look.next, now: look.now }),
    },
  );
  const at = (task: string) => `https://example.org/gallery/${task}`;
  // The task's probe a minute on, past the site's spacing.
  const offered = (
    task: string,
    {
      link = at(task),
      ...x
    }: {
      readonly tryAt?: number;
      readonly link?: string;
      readonly fromList?: string;
      readonly retriedAt?: number;
      readonly epoch?: number;
      readonly named?: boolean;
      readonly watching?: true;
    } = {},
  ) => Effect.andThen(TestClock.adjust("1 minute"), h.probe(task, link, x));
  // Its probe goes out signed out: gallery-dl doesn't read the link, which
  // says nothing of the page, and yt-dlp answers `end`.
  const answers = (end: Parameters<typeof h.finish>[1], signedIn = false) =>
    Effect.gen(function* () {
      yield* Deferred.fail((yield* Queue.take(gdl)).end, cannotRead);
      const y = yield* Queue.take(ytd);
      expect(y.run.cookies !== undefined).toBe(signedIn);
      return yield* h.finish(y, end);
    });
  const tries = (task: string, end: Parameters<typeof h.finish>[1], x = {}) =>
    Effect.gen(function* () {
      expect(yield* offered(task, x)).toEqual({ _tag: "started" });
      return yield* answers(end);
    });
  const unread = { error: failing({ _tag: "downloader", why: "unreadable" }) };
  const away = { error: failing({ _tag: "downloader", why: "turned_away" }) };
  const asksIfBot = { error: failing({ _tag: "downloader", why: "turned_away", bot: true }) };
  return {
    ...h,
    gdl: Queue.take(gdl),
    ytd: Queue.take(ytd),
    // Read anew, as a restart makes another.
    get sites() {
      return h.sites;
    },
    looks,
    look,
    setUp,
    at,
    offered,
    answers,
    tries,
    unread,
    away,
    asksIfBot,
    // yt-dlp, which has the site's clips alone, is refused three in a row.
    closesSecond: Effect.gen(function* () {
      for (const t of ["x", "y", "z"]) {
        yield* offered(t, { link: `https://example.org/clip/${t}` });
        yield* h.finish(yield* Queue.take(ytd), away);
      }
    }),
  };
});
const unreadWait = { code: "page_unread", params: { site: "example.org", tool: "yt-dlp" } };

// Bug: a newer downloader woke the wait, which then only asked for a
// sign-in again, so a person who got the fix still saw the old wait.
it.effect(
  "a page every downloader failed to read waits for a newer one, tries again signed out once that is set up, once for each version, across a restart too, and offers a sign-in as well",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const wait = yield* h.tries("a", h.unread);
      expect(wait).toMatchObject({ e: { _tag: "hold", hold: unreadWait } });
      expect(wait).toMatchObject({ e: { hold: { tryNow: true, params: { signIn: true } } } });
      // The same version has nothing new to say, nor has one being set up.
      expect(yield* h.offered("a")).toMatchObject({ _tag: "hold", hold: unreadWait });
      h.setUp["yt-dlp"] = undefined;
      expect(yield* h.offered("a")).toMatchObject({ _tag: "hold", hold: unreadWait });
      h.setUp["yt-dlp"] = "2";
      expect(woke(["tool:yt-dlp"], wait.e as never)).toBe(true);
      expect(yield* h.tries("a", h.unread)).toMatchObject({ e: { hold: unreadWait } });
      yield* h.restart;
      expect(yield* h.offered("a")).toMatchObject({ _tag: "hold", hold: unreadWait });
      h.setUp["yt-dlp"] = "3";
      expect(yield* h.tries("a", { ok: probed(h.at("a")) })).toMatchObject({ e: { _tag: "done" } });
    }),
);

// Bug: a playlist of hundreds asked a site that took this network for a bot's
// once for each video, and each was told the same.
it.effect(
  "once a site asks one download whether it is a bot, the next ones wait without asking, a list's listing and a name looked for too; Try now lets one ask, and one that gets through lets all go",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const asked = { _tag: "hold", hold: { code: "turned_away", params: { bot: true } } };
      const first = (yield* h.tries("a", h.asksIfBot)).e as { hold: Hold };
      expect(first).toMatchObject(asked);
      const b = yield* h.offered("b");
      expect(b).toMatchObject({ ...asked, hold: { until: first.hold.until, tryNow: true } });
      expect(yield* h.offered("n", { named: true })).toMatchObject(asked);
      const tryAt = yield* h.stamp;
      expect(yield* h.offered("b", { tryAt })).toEqual({ _tag: "started" });
      expect(yield* h.offered("c", { tryAt })).toMatchObject({ hold: { code: "after_trial" } });
      expect(yield* h.answers(h.asksIfBot)).toMatchObject({ e: asked });
      expect(yield* h.offered("c", { tryAt })).toMatchObject(asked);
      yield* TestClock.adjust("1 hour");
      yield* h.tries("c", { ok: probed(h.at("c")) });
      expect(yield* h.tries("n", { ok: probed(h.at("n")) }, { named: true })).toMatchObject({
        e: { _tag: "done" },
      });
      // A site whose lists Arroxy knows by their links.
      expect(yield* h.offered("v", { link: watchLink("v") })).toEqual({ _tag: "started" });
      expect(yield* h.finish(yield* h.ytd, h.asksIfBot)).toMatchObject({ e: asked });
      const list = "https://www.youtube.com/playlist?list=PLlist";
      expect(yield* h.offered("l", { link: list })).toMatchObject(asked);
    }),
);
it.effect(
  "once a site asks a signed-out download whether it is a bot and has a sign-in, those that haven't asked, names looked for too, go out with it at once, until one that asks signed out half an hour on gets through; asked so with the account too, they wait",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const read = (task: string) => ({ ok: probed(h.at(task)) });
      // Whether the look-up goes out with the account, and what it gets.
      const goes = (task: string, end: Parameters<typeof h.finish>[1], x = {}) =>
        Effect.gen(function* () {
          expect(yield* h.offered(task, x)).toEqual({ _tag: "started" });
          const g = yield* h.gdl;
          yield* Deferred.fail(g.end, cannotRead);
          const y = yield* h.ytd;
          yield* "ok" in end ? Deferred.succeed(y.end, end.ok) : Deferred.fail(y.end, end.error);
          return y.run.cookies !== undefined;
        });
      expect(yield* goes("a", h.asksIfBot)).toBe(false);
      expect(yield* h.end).toMatchObject({ e: { _tag: "hold", hold: { code: "pacing" } } });
      expect(yield* goes("a", read("a"))).toBe(true);
      yield* h.end;
      expect(yield* goes("b", read("b"))).toBe(true);
      yield* h.end;
      expect(yield* goes("n", read("n"), { named: true })).toBe(true);
      yield* h.end;
      yield* TestClock.adjust("30 minutes");
      expect(yield* goes("c", read("c"))).toBe(false);
      yield* h.end;
      expect(yield* goes("d", h.asksIfBot)).toBe(false);
      yield* h.end;
      expect(yield* goes("d", h.asksIfBot)).toBe(true);
      const waits = { _tag: "hold", hold: { code: "turned_away", params: { bot: true } } };
      expect(yield* h.end).toMatchObject({ e: waits });
      expect(yield* h.offered("e")).toMatchObject(waits);
      expect(yield* h.offered("m", { named: true })).toMatchObject(waits);
    }),
);

// Bug: each download kept the site's question for itself, so the site's own
// record said it was open while hundreds waited there.
it.effect(
  "a site that asks whether Arroxy is a bot is closed to whoever asked, longer each time in a row, through a restart too; one alone tries when its time comes, or at once with a newer downloader",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const closed = Effect.map(
        Effect.suspend(() => h.sites.gate("example.org")),
        (g) => g.connections.find((c) => c.current)!.closedAccounts,
      );
      const lasts = Effect.map(closed, ([c]) =>
        c === undefined
          ? undefined
          : {
              account: c.account,
              why: c.closed.why,
              minutes: (Date.parse(c.closed.until) - Date.parse(c.closed.since)) / 60_000,
            },
      );
      yield* h.tries("a", h.asksIfBot);
      expect(yield* lasts).toEqual({ account: "anonymous", why: "bot_check", minutes: 30 });
      yield* h.restart;
      const waits = { _tag: "hold", hold: { code: "turned_away", params: { bot: true } } };
      expect(yield* h.offered("b")).toMatchObject(waits);
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offered("b")).toEqual({ _tag: "started" });
      expect(yield* h.offered("a")).toMatchObject({ hold: { code: "after_trial" } });
      yield* h.answers(h.asksIfBot);
      expect(yield* lasts).toEqual({ account: "anonymous", why: "bot_check", minutes: 60 });
      expect(yield* h.offered("a")).toMatchObject(waits);
      h.setUp["yt-dlp"] = "2";
      yield* h.sites.toolReplaced("yt-dlp");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      expect(yield* h.offered("b")).toMatchObject({ hold: { code: "after_trial" } });
      yield* h.answers({ ok: probed(h.at("a")) });
      expect(yield* closed).toEqual([]);
      expect(yield* h.offered("b")).toEqual({ _tag: "started" });
    }),
);

// Who a look-up goes out as is worked out as it is offered, and those in line
// are offered one at a time.
it.effect(
  "once a site asks whether Arroxy is a bot, the look-ups in line there signed out go on with the account, none of them asking signed out first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      const names = ["a", "b", "c", "d"];
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const link = (name: string) => `https://example.org/${name}`;
      const q = yield* queueOf(h, Object.fromEntries(names.map((n) => [n, link(n)])));
      for (const n of names) yield* q.add(n);
      const first = yield* h.call;
      expect(first.run.cookies).toBeUndefined();
      expect(names.slice(1).map(q.code)).toEqual(["pacing", "pacing", "pacing"]);
      yield* h.finish(first, {
        error: failing({ _tag: "downloader", why: "turned_away", bot: true }),
      });
      yield* q.settle;
      for (const n of names.slice(1)) {
        expect(q.code(n)).not.toBe("turned_away");
        yield* TestClock.adjust("1 minute");
        yield* q.settle;
        const c = yield* h.call;
        expect(c.run.cookies).toBeDefined();
        yield* h.finish(c, { ok: probed(link(n)) });
        yield* q.settle;
      }
    }),
);

it.effect(
  "a sign-in that comes while look-ups wait since a site asked whether Arroxy is a bot lets them go on with it, but for one its person has go signed out and one the site refused with it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      const names = ["a", "signed out", "refused", "b", "c"];
      const link = (name: string) => `https://example.org/${encodeURI(name)}`;
      const q = yield* queueOf(h, Object.fromEntries(names.map((n) => [n, link(n)])));
      yield* h.sql`INSERT INTO sites_identities (task, epoch, item, identity, at, why)
        SELECT 'signed out', 1, ${JSON.stringify(["example.org", "/signed%20out"])}, 'anonymous', 0,
          '{"why":"chosen","tried":[]}'`;
      for (const n of names) yield* q.add(n);
      yield* h.finish(yield* h.call, {
        error: failing({ _tag: "downloader", why: "turned_away", bot: true }),
      });
      yield* q.settle;
      expect(names.slice(1).map(q.code)).toEqual(Array(4).fill("turned_away"));
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const st = yield* h.signIns.credential("example.org");
      if (st._tag !== "signed_in") throw new Error("not signed in");
      yield* h.sql`INSERT INTO sites_identities (task, epoch, item, identity, at, why)
        SELECT 'refused', 1, '["example.org","/refused"]', 'anonymous', 0,
          ${JSON.stringify({ why: "connection", tried: [], refusedSignIn: st.credential.hash })}`;
      yield* h.sites.signInChanged("example.org", false);
      for (const n of ["b", "c"]) {
        yield* TestClock.adjust("1 minute");
        yield* q.settle;
        const c = yield* h.call;
        expect(c.run.cookies).toBeDefined();
        yield* h.finish(c, { ok: probed(link(n)) });
        yield* q.settle;
      }
      for (const n of ["signed out", "refused"]) expect(q.code(n)).toBe("turned_away");
    }),
);

// Look-ups `names` in line at one site.  `next`: the one that goes out within
// `minutes`, and whether with the account; `ends`: its answer.
const inLineAt = (names: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.otherSites({ pause: 1000 });
    const link = (name: string) => `https://example.org/${name}`;
    const q = yield* queueOf(h, Object.fromEntries(names.map((n) => [n, link(n)])));
    const signIn = Effect.andThen(
      h.push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]),
      Effect.suspend(() => h.sites.signInChanged("example.org", false)),
    );
    const next = (minutes = 1) =>
      Effect.gen(function* () {
        yield* TestClock.adjust(`${minutes} minutes`);
        yield* q.settle;
        const call = yield* h.call;
        return { call, signedIn: call.run.cookies !== undefined };
      });
    const ends = (call: Call, how: Parameters<typeof h.finish>[1]) =>
      Effect.andThen(h.finish(call, how), q.settle);
    const refused = (x: { readonly bot?: true } = {}) => ({
      error: failing({ _tag: "downloader", why: "turned_away", ...x }),
    });
    const read = { ok: probed(link("read")) };
    return { h, q, signIn, next, ends, asksIfBot: refused({ bot: true }), away: refused(), read };
  });

it.effect(
  "look-ups that wait since a site asked whether Arroxy is a bot, signed out and with the account too, go on as whichever may first, one trying for the rest",
  () =>
    Effect.gen(function* () {
      const names = ["a", "b", "c", "d", "e", "f", "g"];
      const { h, q, signIn, next, ends, asksIfBot, read } = yield* inLineAt(names);
      yield* signIn;
      for (const n of names) yield* q.add(n);
      yield* ends(yield* h.call, asksIfBot);
      // Signed out twice in a row, it stays closed longer than the account.
      const b = yield* next(30);
      expect(b.signedIn).toBe(false);
      yield* ends(b.call, asksIfBot);
      const c = yield* next();
      expect(c.signedIn).toBe(true);
      yield* ends(c.call, asksIfBot);
      expect(["d", "e", "f", "g"].map(q.code)).toEqual(Array(4).fill("turned_away"));
      const d = yield* next(30);
      expect(d.signedIn).toBe(true);
      expect(yield* Queue.size(h.calls)).toBe(0);
      // It ends with no word of the site: the next one tries.
      yield* h.sites.stop(h.step("d", "probe"));
      yield* q.settle;
      const e = yield* next();
      expect(e.signedIn).toBe(true);
      yield* ends(e.call, asksIfBot);
      // Now signed out opens first.
      const f = yield* next(30);
      expect(f.signedIn).toBe(false);
      yield* ends(f.call, read);
      expect((yield* next()).signedIn).toBe(false);
    }),
);

it.effect(
  "look-ups a bot check sent on to an account whose hour is full go signed out again once that may",
  () =>
    Effect.gen(function* () {
      const names = ["a", "b", "c", "d"];
      const { h, q, signIn, next, ends, asksIfBot, read } = yield* inLineAt(names);
      yield* signIn;
      for (const n of names) yield* q.add(n);
      yield* ends(yield* h.call, asksIfBot);
      yield* q.add("a");
      const b = yield* next();
      expect(b.signedIn).toBe(true);
      const { account } = (yield* h.sites.gate("example.org")).accounts[0]!;
      yield* h.sites.setLimits("example.org", account, { hour: 1 });
      yield* ends(b.call, read);
      expect(["a", "c", "d"].map(q.code)).toEqual(Array(3).fill("pacing"));
      for (const _ of ["a", "c", "d"]) {
        const x = yield* next(29);
        expect(x.signedIn).toBe(false);
        yield* ends(x.call, read);
      }
    }),
);

// Bug: Reddit shows nobody anything signed out, and each of a list's links
// asked it so first.
it.effect(
  "a Reddit link goes out with the account at once, and waits for it while its hour is full, never asking signed out",
  () =>
    Effect.gen(function* () {
      const calls = yield* Queue.unbounded<Call>();
      const h = yield* setupWith(undefined, [
        { ...fake(calls), id: "gallery-dl", claims: () => "yes" },
      ]);
      yield* h.push("reddit", [
        { name: "reddit_session", value: "v", domain: ".reddit.com", path: "/" },
      ]);
      const q = yield* queueOf(h, {
        a: "https://www.reddit.com/gallery/1abcde",
        b: "https://www.reddit.com/gallery/1abcdf",
      });
      yield* q.add("a");
      const a = yield* Queue.take(calls);
      expect(a.run.cookies).toBeDefined();
      const { account } = (yield* h.sites.gate("reddit")).accounts[0]!;
      yield* h.sites.setLimits("reddit", account, { hour: 1 });
      yield* h.finish(a, { ok: probed(a.link) });
      yield* q.add("b");
      yield* TestClock.adjust("30 minutes");
      yield* q.settle;
      expect([q.code("b"), yield* Queue.size(calls)]).toEqual(["pacing", 0]);
      yield* TestClock.adjust("31 minutes");
      yield* q.settle;
      expect((yield* Queue.take(calls)).run.cookies).toBeDefined();
    }),
);

it.effect(
  "a site that refuses look-ups signed out without saying why is asked by three while the account can't be asked, then by none until it can, and by one at once when a sign-in comes",
  () =>
    Effect.gen(function* () {
      const names = "abcdefghijklmnop".split("");
      const { h, q, signIn, next, ends, asksIfBot, away } = yield* inLineAt(names);
      for (const [i, n] of names.entries()) yield* q.add(n, i);
      yield* ends(yield* h.call, away);
      for (const _ of ["b", "c"]) yield* ends((yield* next()).call, away);
      expect(q.code("d")).toBe("turned_away");
      yield* TestClock.adjust("1 minute");
      // Whoever waits is woken once the sign-in was looked at, which takes a moment.
      const seen = yield* Deferred.make<void>();
      h.emitted.next = { key: h.queued.by!.lastHold(h.step("d", "probe"))!.keys[0]!, got: seen };
      yield* signIn;
      yield* Deferred.await(seen);
      // Each that goes out in `minutes`: signed out it is refused, and with the
      // account asked whether Arroxy is a bot, which ends it.
      let goesOn: Call | undefined;
      const waiting = names.slice(3);
      const asked = (minutes: number) =>
        Effect.gen(function* () {
          const all: Array<boolean> = [];
          for (let m = 0; m < minutes && all.at(-1) !== true; m++) {
            if (goesOn === undefined) {
              yield* TestClock.adjust("1 minute");
              yield* q.settle;
              // Started, its downloader is on its way.
              if (waiting.every((n) => q.code(n) !== undefined)) continue;
            }
            const call = goesOn ?? (yield* h.call);
            all.push(call.run.cookies !== undefined);
            yield* Deferred.fail(call.end, (all.at(-1) === true ? asksIfBot : away).error);
            // It ends, or goes on with the account at once.
            const then = yield* Effect.raceFirst(h.call, h.end);
            goesOn = "run" in then ? then : undefined;
            // Its owner puts it back in line.
            const name = call.link.split("/").at(-1)!;
            if (goesOn === undefined) yield* q.add(name, names.indexOf(name));
          }
          return all;
        });
      // One at once, which goes on with the account.
      const came = yield* asked(5);
      expect([came[0], came.at(-1)]).toEqual([false, true]);
      // That is closed now: three more ask signed out, and no other.
      expect(yield* asked(25)).toEqual([false, false, false]);
      // Once the account may answer again, one goes for the rest.
      expect((yield* asked(15)).at(-1)).toBe(true);
    }),
);

it.effect(
  "look-ups a site refused signed out go on once the account may be asked, where its sign-in is turned on again before that",
  () =>
    Effect.gen(function* () {
      const names = "abcdefghijkl".split("");
      const { h, q, signIn, next, ends, asksIfBot, away } = yield* inLineAt([...names, "z"]);
      const use = (mode: "auto" | "off") =>
        Effect.gen(function* () {
          h.signInSettings.mode = mode;
          yield* h.sites.signInChanged("example.org", false);
          yield* q.settle;
        });
      // Asked twice in a row whether it is a bot, the account is closed for an hour.
      h.signInSettings.use = "always";
      yield* signIn;
      yield* q.add("z");
      yield* ends(yield* h.call, asksIfBot);
      yield* q.add("z");
      yield* ends((yield* next(30)).call, asksIfBot);
      h.signInSettings.use = "needed";
      yield* use("off");
      // Signed out, refused by three and then by three more, it closes for longer.
      for (const n of names) yield* q.add(n);
      for (const wait of [1, 1, 1, 30, 1, 1]) yield* ends((yield* next(wait)).call, away);
      const until = (account: RegExp) =>
        Effect.map(
          h.sites.gate("example.org"),
          (g) =>
            g.connections.flatMap((c) => c.closedAccounts).find((c) => account.test(c.account))!
              .closed.until,
        );
      expect((yield* until(/^anonymous/)) > (yield* until(/^account/))).toBe(true);
      yield* use("auto");
      const opens = yield* until(/^anonymous/);
      expect(opens).toEqual(yield* until(/^account/));
      // Refused by three more then, it closes again, and that account's going
      // and coming back says nothing new.
      yield* use("off");
      for (const wait of [30, 1, 1]) yield* ends((yield* next(wait)).call, away);
      const again = yield* until(/^anonymous/);
      expect(again > opens).toBe(true);
      yield* use("auto");
      expect(yield* until(/^anonymous/)).toBe(again);
    }),
);

it.effect(
  "a download asked whether Arroxy is a bot has its link looked up again, and those that would go out as it did wait, or have theirs looked up with an account that may go",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const dataOf = (task: string) =>
        Effect.gen(function* () {
          yield* h.probe(task, `https://example.org/${task}`);
          const { e } = yield* h.finish(yield* h.call, {
            ok: probed(`https://example.org/${task}`),
          });
          yield* TestClock.adjust("1 minute");
          return (e as { value: Probed }).value.fetchData;
        });
      const [a, b, c] = [yield* dataOf("a"), yield* dataOf("b"), yield* dataOf("c")];
      yield* h.fetch("a", "example.org", a);
      const asksIfBot = failing({ _tag: "downloader", why: "turned_away", bot: true });
      expect(yield* h.finish(yield* h.call, { error: asksIfBot })).toMatchObject({
        e: { _tag: "reprobe" },
      });
      yield* TestClock.adjust("1 minute");
      const asked = { _tag: "hold", hold: { code: "turned_away", params: { bot: true } } };
      expect(yield* h.probe("a", "https://example.org/a")).toMatchObject(asked);
      expect(yield* h.fetch("b", "example.org", b)).toMatchObject(asked);
      // With an account that may go, its link is looked up again with that, and
      // the site isn't asked signed out.
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      expect(yield* h.fetch("b", "example.org", b)).toEqual({ _tag: "ended" });
      expect(yield* h.end).toMatchObject({ e: { _tag: "reprobe" } });
      yield* h.probe("b", "https://example.org/b");
      const again = yield* h.call;
      expect(again.run.cookies).toBeDefined();
      const { e } = yield* h.finish(again, { ok: probed("https://example.org/b") });
      yield* TestClock.adjust("1 minute");
      yield* h.fetch("b", "example.org", (e as { value: Probed }).value.fetchData);
      expect((yield* h.call).run.cookies).toBeDefined();
      // Out of look-ups for the hour, the account may not: it keeps what it has.
      const { account } = (yield* h.sites.gate("example.org")).accounts[0]!;
      yield* h.sites.setLimits("example.org", account, { hour: 1 });
      expect(yield* h.fetch("c", "example.org", c)).toMatchObject(asked);
    }),
);

it.effect(
  "a download its site turned away waits no longer than its wait was to last, though the clock was set back meanwhile, and asks no sooner",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* TestClock.setTime(DAY_MS);
      yield* h.tries("a", h.away);
      yield* TestClock.setTime(60_000);
      yield* h.restart;
      const away = { _tag: "hold", hold: { code: "turned_away" } };
      const { hold } = (yield* h.offered("a")) as { hold: Hold };
      expect((hold.until! - Number(yield* Clock.currentTimeMillis) * 1000) / (60 * S)).toBe(30);
      yield* TestClock.adjust("28 minutes");
      expect(yield* h.offered("a")).toMatchObject(away);
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a download its site turned away on two connections waits out its half hour on the first, no more and no less, though the clock was set back two hours meanwhile",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const direct = h.set.route;
      yield* TestClock.setTime(DAY_MS);
      yield* h.tries("a", h.away);
      h.set.route = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` };
      yield* h.tries("a", h.away);
      h.set.route = direct;
      yield* TestClock.setTime(DAY_MS - 2 * 3_600_000);
      yield* h.restart;
      // Asked twice: what the first look at it wrote holds the second too.
      for (const _ of [1, 2]) {
        const { hold } = (yield* h.offered("a")) as { hold: Hold };
        const left = (hold.until! - Number(yield* Clock.currentTimeMillis) * 1000) / (60 * S);
        expect(left).toBeGreaterThan(25);
        expect(left).toBeLessThanOrEqual(30);
      }
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["signed out", "with the account"])(
  "a download its site turned away on one connection waits out its time there, though it was the third turned away in a row on another meanwhile: %s",
  (as) =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const signedIn = as === "with the account";
      if (signedIn) {
        h.signInSettings.use = "always";
        yield* h.push("example.org", [
          { name: "sid", value: "v", domain: ".example.org", path: "/" },
        ]);
      }
      const refused = (t: string) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t)).toEqual({ _tag: "started" });
          expect(yield* h.answers(h.away, signedIn)).toMatchObject({
            e: { hold: { code: "turned_away" } },
          });
        });
      const direct = h.set.route;
      yield* refused("a");
      h.set.route = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` };
      for (const t of ["b", "c", "a"]) yield* refused(t);
      h.set.route = direct;
      expect(yield* h.offered("a")).toMatchObject({ hold: { code: "turned_away" } });
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  "back on the first of two connections it was refused on",
  "refused with the account too",
])(
  "Try now on a download its site turned away, %s, still sends it once another's turn is over",
  (how) =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.away);
      if (how.startsWith("back")) {
        const direct = h.set.route;
        h.set.route = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` };
        yield* h.tries("a", h.away);
        h.set.route = direct;
      } else {
        const sid = { name: "sid", value: "v", domain: ".example.org", path: "/" };
        yield* h.push("example.org", [sid]);
        expect(yield* h.offered("a")).toEqual({ _tag: "started" });
        yield* h.answers(h.away, true);
      }
      expect(yield* h.offered("a")).toMatchObject({ hold: { code: "turned_away" } });
      yield* h.offered("b");
      const tryAt = yield* h.stamp;
      const offer = h.probe("a", h.at("a"), { tryAt });
      expect(yield* offer).toMatchObject({ hold: { code: "pacing" } });
      yield* h.answers({ ok: probed(h.at("b")) });
      yield* TestClock.adjust("1 minute");
      expect(yield* offer).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a download its person has go without a sign-in still does once its site refused it, by itself or as the third in a row",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      h.signInSettings.use = "always";
      const pressed = (t: string, how: Parameters<typeof h.answers>[0]) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t)).toMatchObject({ hold: { code: "sign_in" } });
          const tryAt = yield* h.stamp;
          yield* TestClock.adjust("1 minute");
          expect(yield* h.probe(t, h.at(t), { tryAt })).toEqual({ _tag: "started" });
          yield* h.answers(how);
          return tryAt;
        });
      const tryAt = yield* pressed("a", h.away);
      yield* pressed("read", { ok: probed(h.at("read")) });
      yield* TestClock.adjust("20 minutes");
      yield* pressed("b", h.away);
      yield* pressed("c", h.away);
      yield* TestClock.adjust("10 minutes");
      for (const wait of [1, 40]) {
        yield* TestClock.adjust(`${wait} minutes`);
        expect(yield* h.probe("a", h.at("a"), { tryAt })).toEqual({ _tag: "started" });
        yield* h.answers(h.away);
      }
      // Nor once it was read.
      yield* TestClock.adjust("1 hour");
      expect(yield* h.probe("a", h.at("a"), { tryAt })).toEqual({ _tag: "started" });
      yield* h.answers({ ok: probed(h.at("a")) });
      yield* TestClock.adjust("1 day");
      expect(yield* h.offered("a", { tryAt })).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a site that turns three links in a row away from each of two downloaders, twice, is asked by neither for the next ones",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const refused = (t: string) =>
        Effect.gen(function* () {
          // Each downloader's turn waits for the pause after the last request.
          for (const call of [h.gdl, h.ytd]) {
            expect(yield* h.offered(t)).toEqual({ _tag: "started" });
            yield* Deferred.fail((yield* call).end, h.away.error);
            yield* h.end;
          }
        });
      for (const t of ["a", "b", "c"]) yield* refused(t);
      expect(yield* h.offered("d")).toMatchObject({ hold: { code: "turned_away" } });
      yield* TestClock.adjust("30 minutes");
      for (const t of ["d", "e", "f"]) yield* refused(t);
      expect(yield* h.offered("g")).toMatchObject({ hold: { code: "turned_away" } });
    }),
);

it.effect(
  "links added one by one to a site that refuses each to both its downloaders are asked for three at a time, not each by the first downloader before the second has a turn",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const names = "abcdefgh".split("");
      const q = yield* queueOf(h, Object.fromEntries(names.map((n) => [n, h.at(n)])));
      for (const n of names) yield* q.add(n);
      const asked: Array<string> = [];
      for (const call of [h.gdl, h.ytd, h.gdl, h.ytd, h.gdl, h.ytd]) {
        const c = yield* call;
        asked.push(c.link);
        yield* Deferred.fail(c.end, h.away.error);
        const { task, e } = yield* h.end;
        yield* q.held(task, e as { hold: Hold });
        yield* TestClock.adjust("5 seconds");
        yield* q.settle;
      }
      expect(asked).toEqual(["a", "a", "b", "b", "c", "c"].map(h.at));
      expect(["d", "h"].map(q.code)).toEqual(["turned_away", "turned_away"]);
    }),
);

it.effect(
  "a downloader refused three links in a row asks for no more, though the one that would try them next is closed out and never had its turn",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.closesSecond;
      for (const t of ["a", "b", "c"]) {
        expect(yield* h.offered(t)).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.gdl, h.away);
      }
      expect(yield* h.offered("d")).toMatchObject({ hold: { code: "turned_away" } });
    }),
);

it.effect(
  "a list whose links wait for a closed downloader, each read by none before it, keeps no link added after it waiting",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.closesSecond;
      const names = ["a", "b", "c", "own"];
      const q = yield* queueOf(h, Object.fromEntries(names.map((n) => [n, h.at(n)])));
      for (const [i, n] of names.entries()) yield* q.add(n, n === "own" ? undefined : i);
      const asked: Array<string> = [];
      for (const _ of names) {
        yield* TestClock.adjust("5 seconds");
        yield* q.settle;
        const c = yield* h.gdl;
        asked.push(c.link);
        yield* Deferred.fail(c.end, h.unread.error);
        const { task, e } = yield* h.end;
        yield* q.held(task, e as { hold: Hold });
      }
      expect(asked).toEqual(["a", "own", "b", "c"].map(h.at));
    }),
);

it.effect(
  "a downloader's refusals count toward closing it once each; closed while another link tries the next downloader for all, it is open again once that gets through",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.closesSecond;
      const refused = (call: typeof h.gdl, t: string) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t)).toEqual({ _tag: "started" });
          yield* h.finish(yield* call, h.away);
        });
      const waits = { hold: { code: "turned_away" } };
      yield* TestClock.adjust("10 minutes");
      for (const t of ["a", "b", "c"]) yield* refused(h.gdl, t);
      const { hold } = (yield* h.offered("d")) as { hold: Hold };
      yield* TestClock.adjust("17 minutes");
      // The same three end their turns at the next one, and close it no longer.
      for (const t of ["a", "b", "c"]) yield* refused(h.ytd, t);
      expect(yield* h.offered("d")).toMatchObject({ hold: { ...waits.hold, until: hold.until } });
      yield* TestClock.adjust("10 minutes");
      for (const t of ["k", "l", "m"]) yield* refused(h.gdl, t);
      expect(yield* h.offered("d")).toMatchObject(waits);
      yield* TestClock.adjust("70 minutes");
      // Let in, it is open; what it was refused before counts no more, though
      // those links end their turns only now.
      yield* h.offered("d");
      yield* h.finish(yield* h.gdl, { ok: probed(h.at("d")) });
      for (const t of ["k", "l", "m"]) yield* refused(h.ytd, t);
      for (const t of ["e", "f"]) yield* refused(h.gdl, t);
      yield* TestClock.adjust("3 hours");
      const x = "https://example.org/clip/x";
      expect(yield* h.offered("x", { link: x })).toEqual({ _tag: "started" });
      const tries = yield* h.ytd;
      yield* refused(h.gdl, "g");
      expect(yield* h.offered("i")).toMatchObject(waits);
      yield* h.finish(tries, { ok: probed(x) });
      expect(yield* h.offered("i")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a link that tries a closed site for all has its turn with each downloader before its refusal by the first one counts",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.offered("x", { link: "https://example.org/clip/x" });
      const slow = { error: failing({ _tag: "cooldown", on: "site", after: 600_000 }) };
      yield* h.finish(yield* h.ytd, slow);
      yield* TestClock.adjust("10 minutes");
      const turn = (call: typeof h.gdl, t: string, how: Parameters<typeof h.finish>[1]) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t)).toEqual({ _tag: "started" });
          return yield* h.finish(yield* call, how);
        });
      for (const t of ["a", "b"]) {
        yield* turn(h.gdl, t, h.away);
        yield* turn(h.ytd, t, h.away);
      }
      yield* turn(h.gdl, "c", h.away);
      const read = yield* turn(h.ytd, "c", { ok: probed(h.at("c")) });
      expect(read).toMatchObject({ e: { _tag: "done" } });
    }),
);

it.effect(
  "links refused by a downloader while one tries the next one for all close that downloader alone, until the next one lets a link in",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const refused = (call: typeof h.gdl, t: string) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t)).toEqual({ _tag: "started" });
          yield* h.finish(yield* call, h.away);
        });
      yield* h.closesSecond;
      yield* TestClock.adjust("30 minutes");
      yield* refused(h.gdl, "t");
      expect(yield* h.offered("t")).toEqual({ _tag: "started" });
      const tries = yield* h.ytd;
      for (const t of ["g", "k"]) yield* refused(h.gdl, t);
      yield* h.finish(tries, h.away);
      expect(yield* h.offered("d")).toMatchObject({ hold: { code: "turned_away" } });
      // One refusal closes yt-dlp no longer than it was: the next one tries.
      const link = "https://example.org/clip/w";
      expect(yield* h.offered("w", { link })).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.ytd, { ok: probed(link) });
      expect(yield* h.offered("d")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a downloader closed again by its own tries while the next one is closed still opens once that lets a link in",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const link = (t: string) => `https://example.org/clip/${t}`;
      const refused = (t: string) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t)).toEqual({ _tag: "started" });
          yield* h.finish(yield* h.gdl, h.away);
        });
      yield* h.closesSecond;
      yield* TestClock.adjust("30 minutes");
      for (const t of ["o", "p", "q"]) {
        expect(yield* h.offered(t, { link: link(t) })).toEqual({ _tag: "started" });
        yield* h.finish(yield* h.ytd, h.away);
      }
      for (const t of ["a", "b", "c"]) yield* refused(t);
      yield* TestClock.adjust("30 minutes");
      for (const t of ["l", "m", "n"]) yield* refused(t);
      expect(yield* h.offered("d")).toMatchObject({ hold: { code: "turned_away" } });
      const tryAt = yield* h.stamp;
      yield* h.offered("w", { link: link("w"), tryAt });
      yield* h.finish(yield* h.ytd, { ok: probed(link("w")) });
      expect(yield* h.offered("d")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a sign-in that comes while a Try now has one look-up try a closed site lets the next one go at once, where that one ends without an answer",
  () =>
    Effect.gen(function* () {
      const { h, q, signIn, next, ends, away } = yield* inLineAt("abcde".split(""));
      for (const n of "abcde") yield* q.add(n);
      yield* ends(yield* h.call, away);
      for (const _ of ["b", "c"]) yield* ends((yield* next()).call, away);
      yield* TestClock.adjust("1 minute");
      yield* q.press("d");
      expect((yield* h.call).link).toBe("https://example.org/d");
      yield* signIn;
      yield* TestClock.adjust("1 minute");
      yield* q.settle;
      yield* h.sites.stop(h.step("d", "probe"));
      yield* q.settle;
      expect((yield* next()).call.link).toBe("https://example.org/e");
    }),
);

it.effect(
  "one Try now sends a download to a closed site once: refused without a why again, it waits with the others once its own wait is over",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const link = "https://example.org/clip/a";
      // Closed for an hour, by a bot check it met twice in a row.
      yield* h.offered("x", { link: "https://example.org/clip/x" });
      yield* h.finish(yield* h.ytd, h.asksIfBot);
      yield* TestClock.adjust("30 minutes");
      yield* h.offered("x", { link: "https://example.org/clip/x" });
      yield* h.finish(yield* h.ytd, h.asksIfBot);
      const tryAt = yield* h.stamp;
      expect(yield* h.offered("a", { link, tryAt })).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.ytd, h.away);
      yield* TestClock.adjust("35 minutes");
      expect(yield* h.offered("a", { link, tryAt })).toMatchObject({
        hold: { code: "turned_away", params: { bot: true } },
      });
    }),
);

// Bug: the gaps were kept in memory alone, so each start of Arroxy asked a
// site that had just turned this network away again at once.
it.effect(
  "a download its site turned away waits by itself, half an hour, then an hour, through a restart too, while others there go; the third different one in a row closes that account's look-ups, which one alone tries",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const away = { _tag: "hold", hold: { code: "turned_away", params: { site: "example.org" } } };
      const lasts = (x: unknown) => {
        const { until, since } = (x as { hold: Hold }).hold;
        return (until! - since) / (60 * S);
      };
      const first = (yield* h.tries("a", h.away)).e;
      expect(first).toMatchObject(away);
      expect(lasts(first)).toBe(30);
      expect(yield* h.tries("b", { ok: probed(h.at("b")) })).toMatchObject({ e: { _tag: "done" } });
      yield* TestClock.adjust("30 minutes");
      const second = (yield* h.tries("a", h.away)).e;
      expect(lasts(second)).toBe(60);
      yield* h.restart;
      expect(yield* h.offered("a")).toMatchObject({
        hold: { until: (second as { hold: Hold }).hold.until },
      });
      // One it lets in between starts the count over.
      yield* h.tries("c", h.away);
      yield* h.tries("d", h.away);
      yield* h.tries("e", { ok: probed(h.at("e")) });
      yield* h.tries("f", h.away);
      yield* h.tries("g", h.away);
      expect(yield* h.sites.gate("example.org")).toMatchObject({
        connections: [{ closedAccounts: [] }],
      });
      expect(yield* h.tries("i", h.away)).toMatchObject({ e: away });
      expect(yield* h.sites.gate("example.org")).toMatchObject({
        connections: [{ closedAccounts: [{ account: "anonymous", closed: { why: "unclear" } }] }],
      });
      yield* h.restart;
      // Links only the downloader it refused reads.
      const of = (t: string) => ({ link: `https://example.org/clip/${t}` });
      expect(yield* h.offered("j", of("j"))).toMatchObject(away);
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offered("j", of("j"))).toEqual({ _tag: "started" });
      expect(yield* h.offered("k", of("k"))).toMatchObject({ hold: { code: "after_trial" } });
      // Three that try it in vain close it again, for longer.
      const refused = Effect.flatMap(h.ytd, (c) => h.finish(c, h.away));
      yield* refused;
      for (const t of ["k", "l"]) {
        expect(yield* h.offered(t, of(t))).toEqual({ _tag: "started" });
        yield* refused;
      }
      const again = yield* h.offered("m", of("m"));
      expect(again).toMatchObject(away);
      expect(lasts(again)).toBe(60);
    }),
);

it.effect(
  "a download its site turned away on two connections isn't asked for again as the person goes from one to the other and back",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const direct = h.set.route;
      const proxy = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` } as const;
      const away = { _tag: "hold", hold: { code: "turned_away" } };
      const first = (yield* h.tries("a", h.away)).e as { hold: Hold };
      h.set.route = proxy;
      // It waits for its turn there, and is back before it went out.
      yield* h.offered("b");
      expect(yield* h.probe("a", h.at("a"))).toMatchObject({ hold: { code: "pacing" } });
      h.set.route = direct;
      expect(yield* h.offered("a")).toMatchObject({ hold: { until: first.hold.until } });
      yield* h.answers({ ok: probed(h.at("b")) });
      h.set.route = proxy;
      yield* h.tries("a", h.away);
      h.set.route = direct;
      expect(yield* h.offered("a")).toMatchObject({ hold: { until: first.hold.until } });
      yield* h.restart;
      h.set.route = proxy;
      expect(yield* h.offered("a")).toMatchObject(away);
      h.set.route = direct;
      yield* TestClock.adjust("27 minutes");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a site that asked to slow down isn't tried sooner for a newer downloader, though refusals without a why closed it again before",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      // Links only yt-dlp reads.
      const ends = (t: string, end: Parameters<typeof h.finish>[1]) =>
        Effect.gen(function* () {
          const x = { link: `https://example.org/clip/${t}` };
          expect(yield* h.offered(t, x)).toEqual({ _tag: "started" });
          return yield* h.finish(yield* h.ytd, end);
        });
      const slow = { error: failing({ _tag: "cooldown", on: "site", after: 600_000 }) };
      yield* ends("a", slow);
      yield* TestClock.adjust("10 minutes");
      for (const t of ["b", "c", "d"]) yield* ends(t, h.away);
      h.setUp["yt-dlp"] = "2";
      yield* h.sites.toolReplaced("yt-dlp");
      yield* h.restart;
      expect(yield* h.offered("e")).toMatchObject({ hold: { code: "cooldown" } });
    }),
);

it.effect(
  "a list's entry that waited in 1.3 with an account the site had turned away for another entry doesn't ask with it before its time",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const at = Number(yield* h.stamp);
      const until = at + 240 * 60 * S;
      // Hand-written, modeled on a row 1.3.3 keeps.
      yield* h.sql`INSERT INTO sites_identities (task, epoch, item, identity, at, why)
        SELECT 'a', 1, '["example.org","/gallery/a"]', 'signed_in', ${at}, ${JSON.stringify({
          why: "connection",
          tried: [{ engine: "yt-dlp", identity: "anonymous", answer: "turned_away" }],
          wait: {
            held: true,
            spared: true,
            tools: { "gallery-dl": "1", "yt-dlp": "1" },
            route: "direct",
            rounds: 0,
            answersApart: true,
            stamp: at,
            pace: { last: at, at: until, waits: 3, key: "again:turned_away:example.org" },
          },
        })}`;
      expect(yield* h.offered("a")).toMatchObject({ hold: { code: "turned_away", until } });
      yield* TestClock.adjust("4 hours");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

// A pasted list of names is one search each, asked for in a few minutes: some
// 500 requests in an evening had YouTube refuse a whole network.
it.effect(
  "one site is asked for at most 100 names an hour, while a link asked for meanwhile goes at once",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const begun = yield* now;
      const ask = (task: string) => h.probe(task, h.at(task), { named: true });
      for (let i = 0; i < 100; i++) {
        yield* TestClock.adjust("5 seconds");
        expect(yield* ask(`n${i}`)).toEqual({ _tag: "started" });
        yield* h.answers({ ok: probed(h.at(`n${i}`)) });
      }
      yield* TestClock.adjust("5 seconds");
      const held = (yield* ask("last")) as { hold: Hold };
      expect(held).toMatchObject({ _tag: "hold", hold: { code: "pacing", startNow: false } });
      expect(held.hold.until! - begun).toBe(3605 * S);
      expect(yield* h.tries("link", { ok: probed(h.at("link")) })).toMatchObject({
        e: { _tag: "done" },
      });
      yield* TestClock.adjust("1 hour");
      expect(yield* ask("last")).toEqual({ _tag: "started" });
    }),
);

// Bug: a download that had waited signed out offered to always use the
// site's sign-in, which its next try then went without.
it.effect(
  "a block says whether always using the site's sign-in changes the download's next try, and that try goes out so: it does for a new download, not for one that had waited signed out, nor where another site blocks",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      // yt-dlp alone reads a clip, so one held goes on with no other's turn.
      const clip = (task: string, host = "example.org") => ({
        link: `https://${host}/clip/${task}`,
      });
      const tries = (
        task: string,
        end: Parameters<typeof h.finish>[1],
        { signedIn = false, host = "example.org" } = {},
      ) =>
        Effect.gen(function* () {
          expect(yield* h.offered(task, clip(task, host))).toEqual({ _tag: "started" });
          const c = yield* h.ytd;
          expect(c.run.cookies !== undefined).toBe(signedIn);
          return heldBy((yield* h.finish(c, end)).e);
        });
      const heldBy = (e: unknown) => (e as { readonly hold: Hold }).hold;
      const block = { _tag: "cooldown", on: "site", blocked: true } as const;
      const marked = { code: "blocked", followsUse: true };
      yield* tries("waited", h.away);
      yield* TestClock.adjust("30 minutes");
      const waited = yield* tries("waited", { error: failing(block) });
      expect(waited).toMatchObject({ code: "blocked", tryNow: true });
      expect(waited.followsUse).toBeUndefined();
      expect(heldBy(yield* h.offered("new", clip("new")))).toMatchObject(marked);
      yield* TestClock.adjust("1 hour");
      expect(yield* tries("new", { error: failing(block) })).toMatchObject(marked);
      const shows = yield* tries(
        "shows",
        { error: failing({ ...block, host: "example.net" }) },
        { host: "example.com" },
      );
      expect(shows).toMatchObject({ code: "blocked", params: { site: "example.net" } });
      expect(shows.followsUse).toBeUndefined();

      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* TestClock.adjust("2 hours");
      yield* tries("new", { ok: probed(clip("new").link) }, { signedIn: true });
      yield* tries("waited", { ok: probed(clip("waited").link) });
    }),
);

// Bug: a deleted post, a private video, any answer Arroxy had no rule for
// read as a downloader that needs an update, and a post of text alone as one
// that needs a sign-in.
const saying = (said: string): DownloaderError => ({
  _tag: "engine_error",
  code: "test",
  class: { _tag: "downloader", why: "answered" },
  said,
});
it.effect(
  "an answer of the site's no rule knows ends the download at once in the site's words, and a post with nothing in it as nothing to download, each offering the sign-in no account tried; a downloader that broke still waits for a newer one",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      expect(yield* h.tries("a", { error: saying("Clip not found") })).toMatchObject({
        e: {
          _tag: "failed",
          failure: {
            code: "site_answered",
            params: { site: "example.org", said: "Clip not found", signIn: true },
          },
        },
      });
      const empty = { error: failing({ _tag: "downloader", why: "nothing" }) };
      expect(yield* h.tries("b", empty)).toMatchObject({
        e: {
          _tag: "failed",
          failure: { code: "nothing_signed_out", params: { site: "example.org" } },
        },
      });
      expect(yield* h.tries("c", h.unread)).toMatchObject({ e: { hold: unreadWait } });
    }),
);

// A Retry of a download a list added never goes signed in for these.
it.effect(
  "a download a list added ends the same way with no sign-in offered, and one whose files a downloader named, though Arroxy can make none of them, says which, whatever the next one answers; one a downloader found nothing in while the next broke still waits for a newer one",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const ends = (task: string, end: DownloaderError, first: DownloaderError = cannotRead) =>
        Effect.gen(function* () {
          const offered = Effect.andThen(
            TestClock.adjust("1 minute"),
            h.sites.probe(
              { task, epoch: 1, kind: "probe" },
              { link: h.at(task), ...(first === cannotRead ? { fromList: "walk" } : {}) },
              h.onEnd(task),
              0,
              undefined,
            ),
          );
          yield* offered;
          if (first === cannotRead) yield* Deferred.fail((yield* h.gdl).end, first);
          else {
            // One that asked the site leaves the next its turn at the site's pacing.
            yield* h.finish(yield* h.gdl, { error: first });
            yield* offered;
          }
          return (yield* h.finish(yield* h.ytd, { error: end })).e;
        });
      const nothing = failing({ _tag: "downloader", why: "nothing" });
      expect(yield* ends("a", nothing)).toEqual({
        _tag: "failed",
        failure: { code: "no_files", params: {} },
      });
      const answered = yield* ends("b", saying("Clip not found"));
      expect(answered).toMatchObject({ failure: { code: "site_answered" } });
      expect(answered).not.toMatchObject({ failure: { params: { signIn: true } } });
      const params = { names: "a.mp3, b.psd", count: 2 };
      const files: DownloaderError = {
        _tag: "engine_error",
        code: "files_unsupported",
        class: { _tag: "downloader", why: "nothing" },
        params,
      };
      for (const [task, end] of [
        ["c", nothing],
        ["d", saying("Not here")],
      ] as const)
        expect(yield* ends(task, end, files)).toMatchObject({
          failure: { code: "files_unsupported", params },
        });
      // Read empty by one that the next, broken now, may read.
      expect(yield* ends("e", h.unread.error, nothing)).toMatchObject({ hold: unreadWait });
    }),
);

it.effect(
  "with a working sign-in, an answer no rule knows is asked once more with the account, whose answer ends the download with no sign-in offered",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* signedInAt(h, "example.org");
      h.signInSettings.use = "needed";
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      yield* Deferred.fail((yield* h.gdl).end, cannotRead);
      yield* h.finish(yield* h.ytd, { error: saying("Clip not found") });
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      const { e } = yield* h.answers({ error: saying("Members of the channel only") }, true);
      expect(e).toMatchObject({
        _tag: "failed",
        failure: { code: "site_answered", params: { said: "Members of the channel only" } },
      });
      expect(e).not.toMatchObject({ failure: { params: { signIn: true } } });
    }),
);

it.effect(
  "a downloader may ask a site again why it refused only a link a person gave, not one a list added",
  () =>
    Effect.gen(function* () {
      const { probe, call } = yield* setup;
      yield* probe("a", "https://example.org/a");
      expect((yield* call).given).toBe(true);
      yield* TestClock.adjust("1 minute");
      yield* probe("b", "https://example.org/b", { fromList: "walk" });
      expect((yield* call).given).toBe(undefined);
    }),
);

// Bug: SoundCloud's 30 seconds of a Go+ track downloaded as the track, and
// read as finished.
it.effect(
  "an item the site gives only a preview of ends at once, offering a sign-in; with a working one it goes once more with the account, one a list added too, and ends the same where the account gets no more",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const preview = { error: failing({ _tag: "wall", reason: "preview" }) } as const;
      const ends = (signedIn: boolean) => ({
        e: {
          _tag: "failed",
          failure: { code: "preview_only", params: { site: "example.org", signedIn } },
        },
      });
      expect(yield* h.tries("a", preview)).toMatchObject(ends(false));
      yield* signedInAt(h, "example.org");
      h.signInSettings.use = "needed";
      for (const [task, x] of [
        ["b", {}],
        ["c", { fromList: "walk" }],
      ] as const) {
        yield* h.tries(task, preview, x);
        expect(yield* h.offered(task, x)).toEqual({ _tag: "started" });
        expect(yield* h.answers(preview, true)).toMatchObject(ends(true));
      }
    }),
);

it.effect(
  "downloads an older core left waiting for a newer downloader each go again once, with the same one, and end where the site did answer",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      for (const t of ["a", "b"]) yield* h.tries(t, h.unread);
      // As a core that told no answer from a breakage kept them.
      yield* h.sql`UPDATE sites_identities SET why = json_remove(why, '$.wait.answersApart')`;
      yield* h.restart;
      expect(yield* h.tries("a", { error: saying("Clip not found") })).toMatchObject({
        e: { _tag: "failed", failure: { code: "site_answered" } },
      });
      expect(yield* h.tries("b", h.unread)).toMatchObject({ e: { hold: unreadWait } });
      expect(yield* h.offered("b")).toMatchObject({ _tag: "hold", hold: unreadWait });
    }),
);

it.effect(
  "while Arroxy's own disk is full, a page read at last by a newer downloader is told as read",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.unread);
      h.setUp["yt-dlp"] = "2";
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      yield* Deferred.fail((yield* h.gdl).end, cannotRead);
      const y = yield* h.ytd;
      yield* h.sql`PRAGMA query_only = 1`;
      expect(yield* h.finish(y, { ok: probed(h.at("a")) })).toMatchObject({ e: { _tag: "done" } });
    }),
);

it.effect(
  "a page three newer versions couldn't read either ends as not read, saying what was tried",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.unread);
      for (const v of ["2", "3"]) {
        h.setUp["yt-dlp"] = v;
        expect(yield* h.tries("a", h.unread)).toMatchObject({ e: { hold: unreadWait } });
      }
      h.setUp["yt-dlp"] = "4";
      expect(yield* h.tries("a", h.unread)).toMatchObject({
        e: {
          _tag: "failed",
          failure: {
            code: "not_read",
            params: {
              site: "example.org",
              tried: [{}, { engine: "yt-dlp", answer: "unreadable" }],
            },
          },
        },
      });
    }),
);

it.effect(
  "of a site's downloads waiting for a newer version one tries first: read, it lets the rest go; three in a row it can't read leave the rest for the next version, and Try now passes that",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      for (const t of ["a", "b", "c", "d"]) yield* h.tries(t, h.unread);
      h.setUp["yt-dlp"] = "2";
      // `a` tries; `b` waits for how it ends, which wakes it.
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      const b = yield* h.probe("b", h.at("b"));
      expect(b).toMatchObject({ _tag: "hold", hold: unreadWait });
      h.keys.length = 0;
      yield* h.answers(h.unread);
      expect(woke(h.keys, b as never)).toBe(true);
      for (const t of ["b", "c"]) yield* h.tries(t, h.unread);
      expect(yield* h.offered("d")).toMatchObject({ _tag: "hold", hold: unreadWait });
      expect(yield* h.tries("d", h.unread, { tryAt: 9_000 * S })).toMatchObject({
        e: { hold: unreadWait },
      });
      h.setUp["yt-dlp"] = "3";
      yield* h.tries("d", { ok: probed(h.at("d")) });
      for (const t of ["a", "b", "c"])
        expect(yield* h.tries(t, { ok: probed(h.at(t)) })).toMatchObject({ e: { _tag: "done" } });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  { answer: "unreadable", why: "unknown", code: "page_unread" },
  { answer: "turned_away", why: "connection", code: "turned_away" },
] as const)(
  "a wait for a sign-in 1.0.0 kept after a downloader answered $answer reads as $code and tries again signed out",
  ({ answer, why, code }) =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      for (const t of ["a", "b"])
        yield* h.tries(t, { error: failing({ _tag: "downloader", why: answer }) });
      // As 1.0.0 wrote it: no versions, and nothing of the wait.
      yield* h.sql`UPDATE sites_identities SET why = ${JSON.stringify({
        why,
        tried: [
          { engine: "gallery-dl", identity: "anonymous", answer: "no_reader" },
          { engine: "yt-dlp", identity: "anonymous", answer },
        ],
      })}`;
      yield* h.restart;
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      expect(yield* h.probe("b", h.at("b"))).toMatchObject({
        _tag: "hold",
        hold: { code: "pacing" },
      });
      yield* h.answers({ error: failing({ _tag: "downloader", why: answer }) });
      expect(yield* h.offered("a")).toMatchObject({ _tag: "hold", hold: { code } });
    }),
);

it.effect(
  "a sign-in that comes lets a download waiting for a newer version go out signed in, and a page it can't read either waits on, offering none",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.unread);
      yield* h.push("example.org", [{ name: "sid", value: "v", domain: "example.org", path: "/" }]);
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      const signedIn = yield* h.answers(h.unread, true);
      expect(signedIn).toMatchObject({ e: { hold: unreadWait } });
      expect(signedIn).not.toMatchObject({ e: { hold: { params: { signIn: true } } } });
      // A newer version reads it signed in, as it was tried last.
      yield* TestClock.adjust("1 hour");
      h.setUp["yt-dlp"] = "2";
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      expect(yield* h.answers({ ok: probed(h.at("a")) }, true)).toMatchObject({
        e: { _tag: "done" },
      });
    }),
);

it.effect(
  "a post handed to another downloader that can't read its video waits as any page unread, and tries each newer version once",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      expect(yield* h.offered("a", { link: post })).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.gdl, { ok: withHandOff(post) });
      for (const v of ["2", "3"]) {
        expect(yield* h.offered("a", { link: post })).toEqual({ _tag: "started" });
        expect(yield* h.finish(yield* h.ytd, h.unread)).toMatchObject({
          e: { _tag: "hold", hold: { code: "page_unread", params: { site: "x" } } },
        });
        expect(yield* h.offered("a", { link: post })).toMatchObject({ _tag: "hold" });
        h.setUp["yt-dlp"] = v;
      }
    }),
);

it.effect(
  "a site that turned a download away says whether it asked to confirm it isn't a bot, or shows this network only so much, while it waits, tries again and after a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const asks = { code: "turned_away", params: { bot: true } };
      expect(yield* h.tries("b", h.away)).not.toMatchObject({ e: { hold: asks } });
      const limited = failing({ _tag: "downloader", why: "turned_away", limit: true });
      expect(yield* h.tries("c", { error: limited })).toMatchObject({
        e: { hold: { code: "turned_away", params: { limit: true } } },
      });
      expect(yield* h.tries("a", h.asksIfBot)).toMatchObject({ e: { hold: asks } });
      yield* h.restart;
      expect(yield* h.offered("a")).toMatchObject({ hold: asks });
      h.setUp["yt-dlp"] = "2";
      expect(yield* h.offered("c")).toMatchObject({ hold: asks });
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offered("c")).toEqual({ _tag: "started" });
      expect(h.sites.againOf(h.step("c", "probe"))).toMatchObject({ params: { limit: true } });
    }),
);

it.effect("a download its site turned away on one route tries at once on another", () =>
  Effect.gen(function* () {
    const h = yield* toolSetup;
    yield* h.tries("a", h.away);
    h.set.route = { _tag: "proxy", url: `http://127.0.0.1:${yield* listening()}` };
    expect(yield* h.offered("a")).toEqual({ _tag: "started" });
  }).pipe(Effect.scoped),
);

it.effect(
  "a wait Arroxy sees to by itself says when it last tried the site or looked for newer tools, when it next does and whether it does now; a try says what it is to get past until it ends",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const probing = (t: string) => h.sites.againOf(h.step(t, "probe"));
      const checkOf = (x: unknown) => (x as { hold: Hold }).hold.check;
      const first = checkOf((yield* h.tries("a", h.away)).e)!;
      expect(first.next! - first.last).toBe(30 * 60 * S);
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      expect(probing("a")).toMatchObject({ code: "turned_away", params: { site: "example.org" } });
      const later = checkOf((yield* h.answers(h.away)).e)!;
      expect(probing("a")).toBeUndefined();
      expect(later.next! - later.last).toBe(60 * 60 * S);
      // A Try now begins its wait again, no longer than it was.
      const tryAt = yield* h.stamp;
      const pressed = checkOf((yield* h.tries("a", h.away, { tryAt })).e)!;
      expect(pressed.next! - pressed.last).toBe(60 * 60 * S);
      // No downloader read `c`'s page: only a look for newer tools may help.
      Object.assign(h.look, { last: 1 * S, next: 2 * S });
      const c = yield* h.tries("c", h.unread);
      expect(checkOf(c.e)).toEqual({ last: 1 * S, next: 2 * S });
      expect(woke(["tools:look"], c.e as never)).toBe(true);
      h.look.now = true;
      expect(checkOf(yield* h.offered("c"))).toEqual({ last: 1 * S, now: true });
      // No look updates the user's own.
      h.setUp["yt-dlp"] = "own:1";
      expect(checkOf((yield* h.tries("d", h.unread)).e)).toBeUndefined();
    }),
);

it.effect(
  "one Try now tries a waiting download once, though the clock was set back meanwhile",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* TestClock.adjust("3 hours");
      yield* h.tries("a", h.unread);
      const tryAt = yield* h.stamp;
      yield* TestClock.setTime(60_000);
      // The site's spacing holds the try a moment first.
      yield* h.offered("a", { tryAt });
      yield* h.tries("a", h.unread, { tryAt });
      expect(yield* h.offered("a", { tryAt })).toMatchObject({ _tag: "hold", hold: unreadWait });
    }),
);

it.effect(
  "at a site whose lists go to other downloaders than its items, one of each tries first, and three failures of the one leave the other its turn",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const clip = (t: string) => ({ link: `https://example.org/clip/${t}` });
      const clipFails = (t: string) =>
        Effect.gen(function* () {
          expect(yield* h.offered(t, clip(t))).toEqual({ _tag: "started" });
          yield* h.finish(yield* h.ytd, h.unread);
        });
      for (const t of ["a", "b", "c", "d"]) yield* h.tries(t, h.unread);
      for (const t of ["e", "f"]) yield* clipFails(t);
      h.setUp["yt-dlp"] = "2";
      for (const t of ["a", "b", "c"]) {
        expect(yield* h.offered(t)).toEqual({ _tag: "started" });
        if (t === "a") {
          expect(yield* h.offered("e", clip("e"))).toEqual({ _tag: "started" });
          expect(yield* h.offered("f", clip("f"))).toMatchObject({ _tag: "hold" });
          expect(yield* h.probe("b", h.at("b"))).toMatchObject({ _tag: "hold" });
          yield* h.answers(h.unread);
          yield* h.finish(yield* h.ytd, h.unread);
        } else yield* h.answers(h.unread);
      }
      expect(yield* h.offered("d")).toMatchObject({ _tag: "hold", hold: unreadWait });
      yield* clipFails("f");
    }),
);

it.effect(
  "a Facebook post or picture yt-dlp finds no video in goes on to gallery-dl; a video's link stays yt-dlp's",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const both = { anonymous: ["yt-dlp", "gallery-dl"] };
      h.orders.value = { facebook: { post: both, video: { anonymous: ["yt-dlp"] } } };
      const none = { error: failing({ _tag: "downloader", why: "refused" }) };
      for (const [task, link, goesOn] of [
        ["a", "https://www.facebook.com/tidemuseum/posts/pfbid0Abc", true],
        ["b", "https://www.facebook.com/photo/?fbid=12", true],
        ["c", "https://www.facebook.com/watch/?v=12", false],
      ] as const) {
        expect(yield* h.offered(task, { link })).toEqual({ _tag: "started" });
        const ended = yield* h.finish(yield* h.ytd, none);
        if (goesOn) {
          yield* h.offered(task, { link });
          yield* h.finish(yield* h.gdl, none);
        } else expect(ended).toMatchObject({ e: { _tag: "hold", hold: { code: "sign_in" } } });
      }
    }),
);

it.effect(
  "going on signed in, which other downloaders may read, counts as no newer version: a page still ends as not read only once three couldn't read it",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const order = { anonymous: ["gallery-dl", "yt-dlp"], signed_in: ["gallery-dl"] };
      h.orders.value = { x: { item: order, list: order, video: order } };
      const goes = Effect.gen(function* () {
        expect(yield* h.offered("a", { link: post })).toEqual({ _tag: "started" });
        return yield* h.gdl;
      });
      yield* h.finish(yield* goes, h.unread);
      expect(yield* h.offered("a", { link: post })).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.ytd, h.unread);
      yield* h.push(
        "x",
        rules
          .sessionCookiesOf("x")
          .map((name) => ({ name, value: "v", domain: "x.com", path: "/" })),
      );
      for (const v of ["2", "3", "4"]) {
        const c = yield* goes;
        expect(c.run.cookies).toBeDefined();
        expect(yield* h.finish(c, h.unread)).toMatchObject({
          e: { hold: { code: "page_unread" } },
        });
        h.setUp["gallery-dl"] = v;
      }
      expect(yield* h.finish(yield* goes, h.unread)).toMatchObject({
        e: { _tag: "failed", failure: { code: "not_read" } },
      });
    }),
);

it.effect(
  "a download that went on signed in, its page read or not yet, says the sign-in expired once it has, not that the page can't be read",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const expire = Effect.gen(function* () {
        const st = yield* h.signIns.credential("example.org");
        if (st._tag === "signed_in") yield* h.signIns.expire(st.credential);
      });
      const signIn = (value: string) =>
        h.push("example.org", [{ name: "sid", value, domain: "example.org", path: "/" }]);
      const expired = { _tag: "hold", hold: { code: "sign_in", params: { why: "expired" } } };
      // `a` was read signed in, and is looked up again much later.
      yield* h.tries("a", h.unread);
      yield* signIn("1");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      yield* h.answers({ ok: probed(h.at("a")) }, true);
      // `b`, unread signed out with a sign-in there, waits only for the site's spacing.
      expect(yield* h.tries("b", h.unread)).toMatchObject({ e: { _tag: "hold" } });
      yield* expire;
      yield* TestClock.adjust("2 hours");
      for (const t of ["a", "b"]) expect(yield* h.offered(t)).toMatchObject(expired);
    }),
);

it.effect(
  "only a newer version of a downloader that couldn't read the page counts toward the three its wait ends at",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.unread);
      // gallery-dl doesn't read this kind of link at all.
      for (const v of ["2", "3", "4", "5"]) {
        h.setUp["gallery-dl"] = v;
        expect(yield* h.tries("a", h.unread)).toMatchObject({ e: { hold: unreadWait } });
      }
    }),
);

it.effect(
  "once no download waits on a site that turned this connection away, the next one it turns away waits half an hour again",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const waitOf = (x: { readonly e: unknown }) => {
        const { last, next } = (x.e as { hold: Hold }).hold.check!;
        return (next! - last) / 60 / S;
      };
      expect(waitOf(yield* h.tries("a", h.away))).toBe(30);
      yield* TestClock.adjust("30 minutes");
      expect(waitOf(yield* h.tries("a", h.away))).toBe(60);
      // Stopped or cancelled in the middle of a try, it gives its turn up too.
      yield* h.tries("b", h.away);
      yield* TestClock.adjust("60 minutes");
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      const stopped = (t: string) => Effect.andThen(h.gdl, h.sites.stop(h.step(t, "probe")));
      yield* stopped("a");
      expect(yield* h.offered("b")).toEqual({ _tag: "started" });
      yield* stopped("b");
      for (const t of ["a", "b"]) yield* h.sites.taskEnded(t);
      expect(waitOf(yield* h.tries("c", h.away))).toBe(30);
      // Let in, but its page unread, it waits for a newer downloader instead.
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.tries("c", h.unread)).toMatchObject({ e: { hold: unreadWait } });
      expect(waitOf(yield* h.tries("d", h.away))).toBe(30);
    }),
);

it.effect("a version set up while a download is trying the one before it is tried next", () =>
  Effect.gen(function* () {
    const h = yield* toolSetup;
    expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    yield* Deferred.fail((yield* h.gdl).end, cannotRead);
    const y = yield* h.ytd;
    h.setUp["yt-dlp"] = "2";
    const { until } = ((yield* h.finish(y, h.unread)).e as { hold: Hold }).hold;
    expect(until).toBeLessThanOrEqual(Number(yield* Clock.currentTimeMillis) * 1000);
    expect(yield* h.offered("a")).toEqual({ _tag: "started" });
  }),
);

it.effect(
  "a download gone on signed in goes back to its wait for a newer version when the user signs out before its turn, not to a wait for a sign-in",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.push("example.org", [{ name: "sid", value: "v", domain: "example.org", path: "/" }]);
      expect(yield* h.tries("a", h.unread)).toMatchObject({ e: { _tag: "hold" } });
      yield* h.signIns.remove("example.org", false);
      expect(yield* h.offered("a")).toMatchObject({ _tag: "hold", hold: unreadWait });
      h.setUp["yt-dlp"] = "2";
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a list inside another whose page no downloader could read ends as not read, so the list around it goes on without it",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* TestClock.adjust("1 minute");
      const link = h.at("tab");
      const step = { ...h.step("a", "probe"), on: "l2" };
      const started = yield* h.sites.probe(step, { link, walk: walkOf([]).walk }, h.onEnd("a"));
      expect(started).toEqual({ _tag: "started" });
      expect(yield* h.answers(h.unread)).toMatchObject({
        e: { _tag: "failed", failure: { code: "not_read" } },
      });
    }),
);

it.effect(
  "a wait whose try a restart cut short is over once the page is read: a sign-in its download then needs is asked for the first time, not as one the site refused",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.unread);
      h.setUp["yt-dlp"] = "2";
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      yield* h.gdl;
      yield* h.restart;
      const read = yield* h.tries("a", { ok: probed(h.at("a")) });
      const { fetchData } = (read.e as { value: { fetchData: FetchData } }).value;
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("a", "example.org", fetchData)).toEqual({ _tag: "started" });
      expect(
        yield* h.finish(yield* h.ytd, { error: failing({ _tag: "wall", reason: "sign_in" }) }),
      ).toMatchObject({ e: { _tag: "reprobe" } });
    }),
);

it.effect("a try that ends asking for a sign-in lets the site's next one go at once", () =>
  Effect.gen(function* () {
    const h = yield* toolSetup;
    for (const t of ["a", "b"]) yield* h.tries(t, h.unread);
    h.setUp["yt-dlp"] = "2";
    expect(yield* h.tries("a", { error: failing({ _tag: "wall", reason: "age" }) })).toMatchObject({
      e: { hold: { code: "sign_in", params: { why: "age" } } },
    });
    expect(yield* h.offered("b")).toEqual({ _tag: "started" });
  }),
);

it.effect(
  "a newer version of one downloader is tried while another's can't be set up, and a downloader the wait had none of wakes it too",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      h.setUp["gallery-dl"] = undefined;
      const { e } = yield* h.tries("a", h.unread);
      expect(woke(["tool:gallery-dl"], e as never)).toBe(true);
      h.setUp["yt-dlp"] = "2";
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a page unread with the user's own downloader says it is theirs, and one still waiting after two months still knows what it tried, and tries again",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      h.setUp["yt-dlp"] = "own:1";
      expect(yield* h.tries("a", h.unread)).toMatchObject({
        e: { hold: { code: "page_unread", params: { tool: "yt-dlp", own: true } } },
      });
      yield* h.tries("b", h.unread);
      yield* TestClock.adjust("60 days");
      yield* h.restart;
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      expect(yield* h.probe("b", h.at("b"))).toMatchObject({
        _tag: "hold",
        hold: {
          code: "page_unread",
          params: { tried: [{ answer: "no_reader" }, { answer: "unreadable" }] },
        },
      });
    }),
);

// An answer of the site's that no downloader tells apart, as that it is
// still at work on a video, passes with no newer downloader.
it.effect(
  "an unread page is tried again with the same downloaders after an hour, then at longer waits up to a day, one download at a site first, and once it is read the rest go too",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const waitOf = (e: unknown) => {
        const { until, since } = (e as { hold: Hold }).hold;
        return (until! - since) / 3_600 / S;
      };
      yield* h.tries("b", h.unread);
      yield* TestClock.adjust("1 hour");
      const waits: Array<number> = [];
      for (const hours of [3, 6, 12, 24, 24]) {
        const { e } = yield* h.tries("a", h.unread);
        expect(e).toMatchObject({ hold: { code: "page_unread" } });
        waits.push(waitOf(e));
        expect(yield* h.offered("b")).toMatchObject({ _tag: "hold", hold: unreadWait });
        yield* TestClock.adjust(`${hours} hours`);
      }
      expect(waits).toEqual([3, 6, 12, 24, 24]);
      expect(yield* h.offered("a")).toEqual({ _tag: "started" });
      expect(yield* h.probe("b", h.at("b"))).toMatchObject({ _tag: "hold", hold: unreadWait });
      expect(yield* h.answers({ ok: probed(h.at("a")) })).toMatchObject({ e: { _tag: "done" } });
      expect(yield* h.offered("b")).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a list entry's wait goes with it to the download made for it, which doesn't try again what the entry tried",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const item = { site: "example.org", id: "e1" };
      const ask = (task: string, on: { readonly on?: string } = {}) =>
        Effect.andThen(
          TestClock.adjust("1 minute"),
          h.sites.probe(
            { ...h.step(task, "probe"), ...on },
            { link: h.at("e1"), item },
            h.onEnd(task),
          ),
        );
      expect(yield* ask("list", { on: "e1" })).toEqual({ _tag: "started" });
      expect(yield* h.answers(h.unread)).toMatchObject({ e: { _tag: "hold", hold: unreadWait } });
      yield* h.sites.itemMoves("list", "entry", 1, item);
      expect(yield* ask("entry")).toMatchObject({ _tag: "hold", hold: unreadWait });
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
  // A clip is a stretch of a video it doesn't name, keyed as itself; a
  // channel's live page is the video it streams now, which it doesn't name.
  [
    "https://www.youtube.com/clip/UgkxAbCdEfGhIjKlMnOpQrStUvWxYz012345",
    "item",
    { site: "youtube", id: "clip/UgkxAbCdEfGhIjKlMnOpQrStUvWxYz012345" },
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
  // A hashtag's page, in any case, and its Shorts.
  ["https://www.youtube.com/hashtag/Blender", "list", undefined, "playlist", true],
  ["https://www.youtube.com/hashtag/blender/shorts", "list", undefined, "playlist", true],
  ["https://music.youtube.com/search?q=desk+build", "list", undefined, "search", true],
  [
    "https://www.youtube.com/channel/UCfixturewoodAAAAAAAAAAA/search?query=desk",
    "list",
    undefined,
    "search",
    true,
  ],
  ["https://www.youtube.com/@fixturewood/search?query=desk", "list", undefined, "search", false],
  // YouTube Music's browse and show pages, a podcast's by its playlist's id.
  ["https://music.youtube.com/browse/VLPLxyz", "list", undefined, "playlist", true],
  ["https://music.youtube.com/browse/MPREb_album", "list", undefined, "album", true],
  ["https://music.youtube.com/browse/UCfixturewoodAAAAAAAAAAA", "list", undefined, "channel", true],
  ["https://music.youtube.com/show/VLPLpodcast", "list", undefined, "playlist", true],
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

it("a link to YouTube's home is taken by no downloader, while a search's and a video's opened from it are", () => {
  for (const home of [
    "https://www.youtube.com/",
    "https://youtube.com",
    "https://m.youtube.com/?gl=US",
  ])
    expect(rules.recognize(home), home).toMatchObject({ taken: false });
  for (const link of [
    "https://www.youtube.com/results?search_query=desk+build",
    "https://www.youtube.com/?v=dFx7mAdeUpZ",
    "https://www.youtube.com/watch?v=dFx7mAdeUpZ",
  ])
    expect(rules.recognize(link), link).toMatchObject({ taken: true });
});

// A podcast's playlist and an episode's video look like any other in their
// plain links and in what yt-dlp reports of them, so those guess nothing.
it.each([
  ["https://music.youtube.com/browse/MPSPPLpodcast", "podcasts"],
  ["https://music.youtube.com/podcast/aBcDeFgHiJk", "podcasts"],
  ["https://www.youtube.com/@fixturewood/podcasts", "podcasts"],
  ["https://www.youtube.com/playlist?list=PLpodcast", undefined],
  ["https://music.youtube.com/playlist?list=PLpodcast", "music"],
  ["https://podcasts.apple.com/us/podcast/fixture-wood/id1234567890?i=1000123456789", "podcasts"],
  ["https://on.soundcloud.com/aBcDeFgHiJkLmNoPqR", "music"],
] as const)("%s gets the library type %s from its link", (link, type) => {
  const r = rules.recognize(link);
  expect(r._tag === "link" ? r.libraryType : "ignored").toBe(type);
});

// yt-dlp reports a hashtag's page under the link it was given, which keys
// the list whatever case the tag was typed in.
it("keys a YouTube hashtag's page by the link yt-dlp reports for it, from a captured walk", () => {
  const walk = JSON.parse(
    fs.readFileSync(
      new URL("../../engine-ytdlp/test/captured/youtube-hashtag-listing.json", import.meta.url),
      "utf8",
    ),
  ) as { readonly stdout: ReadonlyArray<string> };
  const header = JSON.parse(
    walk.stdout.find((l) => l.startsWith("ARXLIST "))!.slice("ARXLIST ".length),
  ) as { readonly webpage_url: string };
  expect(names(header.webpage_url).list?.key).toEqual({ site: "youtube", id: "hashtag/blender" });
  expect(names("https://www.youtube.com/hashtag/BLENDER").list?.key).toEqual({
    site: "youtube",
    id: "hashtag/blender",
  });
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
  // The other links yt-dlp 2026.11.23 reads as a post (TwitterIE,
  // TwitterCardIE); `/i/web/status/` below, from a capture.
  ["https://twitter.com/statuses/1790000000000000001", { site: "x", id: "1790000000000000001" }],
  ["https://x.com/i/videos/1790000000000000001", { site: "x", id: "1790000000000000001" }],
  ["https://x.com/i/videos/tweet/1790000000000000001", { site: "x", id: "1790000000000000001" }],
  [
    "https://twitter.com/i/cards/tfw/v1/1790000000000000001",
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

// yt-dlp keeps the link it was handed as a post's own (`webpage_url`),
// which keys the post's offer, and names the info by its media's id.
it("keys an X post by the link yt-dlp gives as its own, from a captured walk of its /i/web/status/ link", () => {
  const capture = JSON.parse(
    fs.readFileSync(
      new URL("../../engine-ytdlp/test/captured/x-web-status-post.json", import.meta.url),
      "utf8",
    ),
  ) as { readonly stdout: ReadonlyArray<string> };
  const info = JSON.parse(capture.stdout[0]!) as { readonly webpage_url: string };
  expect(names(info.webpage_url)).toEqual({
    names: "item",
    item: { site: "x", id: "910031516746514432" },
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
  // A post's quotes, however the post is linked.
  [
    "https://x.com/i/web/status/1790000000000000001/quotes",
    { site: "x", id: "quotes/1790000000000000001" },
  ],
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

// Words typed for a site and that site's own search link pasted are one
// list, whatever the words hold.
const hardWords = "rock & roll #1: 東京 a+b";
const typed = encodeURIComponent(hardWords);
it.each([
  ["youtube", `https://www.youtube.com/results?search_query=${typed}`],
  ["youtube-music", `https://music.youtube.com/search?q=${typed}`],
  ["x", `https://x.com/search?q=${typed}&src=typed_query`],
  ["bluesky", `https://bsky.app/search?q=${typed}`],
  ["soundcloud", `https://soundcloud.com/search/sounds?q=${typed}`],
  ["soundcloud", `https://soundcloud.com/search?q=${typed}`],
] as const)("a search typed for %s is the list that %s pasted names, a search", (key, pasted) => {
  const list = names(rules.linkOf({ _tag: "search", on: key, words: hardWords })!).list;
  expect(list).toEqual(names(pasted).list);
  expect(list?.kind).toBe("search");
  expect(new URLSearchParams(list!.key!.id.split("?")[1]).get("q")).toBe(hardWords);
  expect(rules.wordsOf(pasted)).toBe(hardWords);
  expect(rules.wordsOf(pasted.replace("?", "/?"))).toBe(hardWords);
});

// Its account may get the whole track, as a SoundCloud member's does.
it.effect(
  "a search's track listed at the length of SoundCloud's preview is only a preview until the site has a working sign-in",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const previewOnly = h.sites.previewOnly("soundcloud", "search", 30_000);
      expect(yield* previewOnly).toBe(true);
      yield* signedInAt(h, "soundcloud");
      expect(yield* previewOnly).toBe(false);
    }),
);

// An account's page on X, Instagram, Bluesky and TikTok, its profile or a tab, is
// keyed by the account's own id its listing reports, never by the name a
// link shows, so a renamed account's pages stay theirs (see docs/adr/0010-items-keyed-by-site-id.md); a link by
// the id names it at once.  Ids hand-written, in each site's form.
const accountPages = [
  ["https://x.com/Jo", "44196397", { site: "x", id: "44196397" }],
  ["https://x.com/Jo/media", "44196397", { site: "x", id: "44196397/media" }],
  ["https://x.com/Jo/media?filter=video", "44196397", { site: "x", id: "44196397/media/video" }],
  // A filter gallery-dl doesn't read, so it walks the whole tab.
  ["https://x.com/Jo/media?lang=en&filter=video", "44196397", { site: "x", id: "44196397/media" }],
  // Two names X has for one tab: the older one's list is the newer one's too.
  ["https://x.com/Jo/all", "44196397", { site: "x", id: "44196397/tweets" }],
  ["https://x.com/Jo/replies", "44196397", { site: "x", id: "44196397/with_replies" }],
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
it("names a SoundCloud user's tracks by their API link as their page does", () => {
  expect(names("https://api.soundcloud.com/users/207965082").list?.key).toEqual(
    rules.listKeyOf("https://soundcloud.com/jo-music/tracks", false, "207965082"),
  );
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
    "https://www.facebook.com/somepage/posts/our-new-hall/pfbid02abcDEF",
    k("facebook", "posts/pfbid02abcDEF"),
    undefined,
  ],
  [
    "https://www.facebook.com/media/set/?set=pcb.10153807558977570&type=1",
    k("facebook", "posts/10153807558977570"),
    undefined,
  ],
  // A picture by its own id, whichever post or album its link opens it in.
  [
    "https://www.facebook.com/photo/?fbid=10160743390456729&set=pcb.12",
    k("facebook", "photos/10160743390456729"),
    undefined,
  ],
  [
    "https://m.facebook.com/photo.php?fbid=10160743390456729&id=3",
    k("facebook", "photos/10160743390456729"),
    undefined,
  ],
  [
    "https://www.facebook.com/Facebook/photos/a.10152716010956729/10160743390456729",
    k("facebook", "photos/10160743390456729"),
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
    "https://www.bbc.co.uk/iplayer/episodes/b0xyzt12/glass-harbour",
    undefined,
    { kind: "show", key: k("bbc", "episodes/b0xyzt12") },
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
  ["https://www.pinterest.com/pin/12345/", k("pinterest", "/pin/12345/"), undefined],
  ["https://www.pinterest.de/pin/12345", k("pinterest", "/pin/12345/"), undefined],
  ["https://pinterest.co.uk/pin/a-kitchen--12345/", k("pinterest", "/pin/12345/"), undefined],
  ["https://br.pinterest.com/pin/12345/sent/?sender=1", k("pinterest", "/pin/12345/"), undefined],
  [
    "https://pinterest.example.org/pin/12345/",
    k("pinterest.example.org", "/pin/12345/"),
    undefined,
  ],
] as const)("%s names %o, its list %o", (link, item, list) => {
  const r = names(link);
  expect([r.item, r.list]).toEqual([item, list]);
  expect(r.names).toBe(list === undefined ? "item" : "list");
});
// A file's `{id}` (Lectures' "‹title› [‹site id›]"): a link the site's rule
// keys by its path shows that path's last segment, at a known site as at
// the generic one, never the path with its slashes; a site's own id shows
// as it is (a pin was once named "[_pin_<id>_]").
it.each([
  ["https://www.pinterest.com/pin/100000000000000001/", "100000000000000001"],
  ["https://example.org/media/clip.mp4?x=1", "clip"],
  ["https://www.facebook.com/watch/?v=1388064706077874", "1388064706077874"],
  ["https://www.twitch.tv/videos/635475444", "v635475444"],
])("%s shows its id in names as %s", (link, shown) => {
  const r = rules.recognize(link);
  const item = r._tag === "link" ? r.item : undefined;
  expect(item && rules.namedId(item)).toBe(shown);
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

// Whether a link says what it names, or the core only reads it so until
// its probe: a host no rule claims, a path a site's rule doesn't know,
// read as an item or as a gallery, and a rule that names nothing guess;
// a rule's own reading, `NONE` included, says.
it.each([
  ["https://unknown-host.example/watch/42", true],
  ["https://unknown-host.example/harbor-os-2.4.iso?expires=1", false],
  ["https://rumble.com/c/Styxhexenhammer666", true],
  ["https://www.deviantart.com/Jo/favourites/", true],
  ["http://fixture.test/page/7", true],
  ["http://fixture.test/item/abc", false],
  ["http://fixture.test/list/abc", false],
  ["http://fixture.test/item/abc?list=xyz", false],
  ["https://www.twitch.tv/shroomztv", false],
  ["https://www.youtube.com/watch?v=dFx7mAdeUpZ", false],
] as const)("%s guesses what it names: %s", (link, guessed) => {
  const r = rules.recognize(link);
  expect(r._tag === "link" && r.guessed === true).toBe(guessed);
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
  // Upstream's, without the `-2` of a changed build of Arroxy's own.
  const pinned = pins["gallery-dl"].version.replace(/-\d+$/, "");
  expect([captured.version, captured.exit]).toEqual([pinned, 0]);
  expect(extractorExamples.length).toBeGreaterThan(100);
  const siteOf = (category: string) => (category === "twitter" ? "x" : category);
  // On another host than its site's links: a CDN.
  const elsewhere = ["twitter/image"];
  // Share links, which name what they share only once their probe follows
  // them.
  const shares = ["instagram/share", "pixiv/me", "reddit/redirect"];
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

// A dev or test core has seven siblings of the fixture site, each a site of
// its own by either of the hosts the fixture site serves it on, with its own
// sign-in.
it("a core with the fixture site knows each sibling the fixture site serves as a site of its own, by its own host and its shown one, its home and sign-in pages over the http it serves", () => {
  const dev = siteRules({ fixture: true });
  expect(dev.recognize(fixtureSite.link("a"))).toMatchObject({ site: "fixture" });
  expect(fixtureSite.SIBLINGS).toHaveLength(7);
  for (const s of fixtureSite.SIBLINGS)
    for (const host of [s.host, s.shown])
      expect(dev.recognize(fixtureSite.link("a", host))).toMatchObject({ site: s.site });
  expect(dev.names).toContainEqual({
    site: "fixture-b",
    name: "Bramble Clips",
    home: "http://b.fixture.test/",
  });
  expect(dev.signInSites).toContain("fixture-d");
  expect(dev.signInPageOf("fixture-d")).toBe("http://d.fixture.test/account");
  // Get access opens the site's home.
  expect(dev.signInPageOf("fixture-d", true)).toBe("http://d.fixture.test/");
  expect(dev.hostsOf("fixture-d")).toEqual(["d.fixture.test", "dunmoorfilms.video"]);
});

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

// Bug: with one host sent around the computer's proxy, what its share led to
// was asked for around it too, on a host the proxy is for.  Hand-written answers.
it.effect(
  "a share link's redirects, and the post they lead to, each go out on their own host's route, where a refusal holds only what goes that way",
  () =>
    Effect.gen(function* () {
      const gdl = yield* Queue.unbounded<Call>();
      const { set, probe, end } = yield* setupWith(undefined, [{ ...fake(gdl), id: "gallery-dl" }]);
      const [around, proxy] = [yield* proxiedSite, yield* proxiedSite];
      set.route = proxy.route;
      set.routeOf = (link) => (new URL(link).host === "reddit.com" ? around.route : undefined);
      const post = "https://www.reddit.com/r/pics/comments/abc123/a_title/";
      const share = "www.reddit.com/r/pics/s/abc456GHIJ";
      around.answers.push({ status: 301, headers: { location: `http://${share}` } });
      yield* probe("a", "http://reddit.com/r/pics/s/abc456GHIJ");
      expect(yield* end).toMatchObject({ e: { _tag: "hold", hold: { code: "pacing" } } });
      expect([around.asked, proxy.asked]).toEqual([["reddit.com/r/pics/s/abc456GHIJ"], []]);
      yield* TestClock.adjust("1 minute"); // past the site's spacing
      proxy.answers.push({ status: 429 });
      yield* probe("a", "http://reddit.com/r/pics/s/abc456GHIJ");
      expect(yield* end).toMatchObject({ e: { _tag: "hold", hold: { code: "cooldown" } } });
      expect(proxy.asked).toEqual([share]);
      // One that leads to another site's share is asked no further.
      around.answers.push({ status: 301, headers: { location: "http://vt.tiktok.com/ZSabc/" } });
      yield* TestClock.adjust("1 minute");
      yield* probe("b", "http://reddit.com/r/pics/s/zzz456GHIJ");
      expect(yield* end).toMatchObject({ task: "b" });
      yield* TestClock.adjust("15 minutes");
      proxy.answers.push({ status: 301, headers: { location: post } });
      yield* probe("a", "http://reddit.com/r/pics/s/abc456GHIJ");
      expect(yield* end).toMatchObject({ e: { _tag: "hold", hold: { code: "pacing" } } });
      expect(around.asked.slice(1)).toEqual(["reddit.com/r/pics/s/zzz456GHIJ"]);
      expect(proxy.asked).toEqual([share, share]);
      yield* TestClock.adjust("1 minute");
      yield* probe("a", "http://reddit.com/r/pics/s/abc456GHIJ");
      expect(yield* Queue.take(gdl)).toMatchObject({ link: post, route: proxy.route });
    }),
);

// Bug: with one host sent around the computer's proxy, a signed-in request
// it turned down had the account asked about around the proxy too, on the
// site's own host.  Hand-written answers.
it.effect("whether a sign-in still stands is asked on the route of the page asked", () =>
  Effect.gen(function* () {
    const { set, probe, end, push, signInSettings } = yield* setup;
    const [around, proxy] = [yield* proxiedSite, yield* proxiedSite];
    set.route = proxy.route;
    set.routeOf = (link) =>
      new URL(link).host === "slowskyfilms.video" ? around.route : undefined;
    signInSettings.use = "always";
    yield* push("fixture", [
      { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" },
    ]);
    around.answers.push({ status: 200 });
    yield* probe("a", "http://slowskyfilms.video/share/abc");
    yield* end;
    expect(around.asked).toEqual(["slowskyfilms.video/share/abc"]);
    expect(proxy.asked).toEqual(["fixture.test/account"]);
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
      const { set, probe, end, push, sites } = yield* setupWith(undefined, [
        { ...fake(gdl), id: "gallery-dl" },
      ]);
      const api = yield* proxiedSite;
      set.route = api.route;
      yield* push("fixture", [
        { name: "fixture_session", value: "s3cret", domain: "fixture.test", path: "/" },
      ]);
      const { account } = (yield* sites.gate("fixture")).accounts[0]!;
      yield* sites.setLimits("fixture", undefined, { pause: 60_000 });
      yield* sites.setLimits("fixture", account, { pause: 60_000 });
      const post = "http://fixture.test/item/abc";
      api.answers.push({ status: 200 }, { status: 301, headers: { location: post } });
      const share = "http://fixture.test/share/abc";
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
      expect(api.cookies).toEqual([undefined, "fixture_session=s3cret"]);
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

// A walk that records what Sites hands it and answers each batch from
// `answers`, `more` once they run out.
const walkOf = (answers: ReadonlyArray<"more" | "enough">, more: Partial<SitesWalk> = {}) => {
  const lists: Array<{ readonly list: ItemKey; readonly header: ListHeader }> = [];
  const batches: Array<{
    readonly rows: ReadonlyArray<WalkRow>;
    readonly cursor: Json;
    readonly applied: ReadonlyArray<string>;
    readonly unrecognized: number;
    readonly last?: boolean;
  }> = [];
  const walk: SitesWalk = {
    filters: [],
    list: (list, header) => Effect.sync(() => void lists.push({ list, header })),
    entries: (rows, cursor, applied, unrecognized, last) =>
      Effect.sync(() => {
        batches.push({
          rows,
          cursor,
          applied,
          unrecognized,
          ...(last === undefined ? {} : { last }),
        });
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
  "a batch its downloader says no row follows reaches the walk as its listing's last, whatever the walk answers it",
  () =>
    Effect.gen(function* () {
      const three = ["a", "b", "c"];
      const site = yield* fixtureSiteOf(three.map(small), [playlistOf("pl", three)]);
      const { set, probe, end } = yield* setupWith(undefined, [fixture]);
      set.route = viaProxy(site);
      const w = walkOf(["more", "enough"]);
      expect(yield* probe("a", fixtureSite.listLink("pl"), { walk: w.walk })).toEqual({
        _tag: "started",
      });
      expect(yield* end).toMatchObject({ task: "a", e: { _tag: "done" } });
      expect(w.batches.map((b) => [b.rows.length, b.last])).toEqual([
        [2, false],
        [1, true],
      ]);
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

// ---- What fresh offers hold: within a budget, oldest out first, and a
// sweep that lets go of those past when their downloader said they go stale.

const watchLink = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, "x")}`;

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
      ).toEqual({
        task: "b",
        // Arroxy's own fault, never "yt-dlp failed" of a tool that answered.
        e: { _tag: "failed", failure: { code: "link_not_recognized", params: {} } },
      });
    }),
);

// A list row its listing gave whole, as a profile's mixed post, carries
// that listing to the walk of the post in the same task, which lists it
// once with no request; its videos' offers answer their entry probes as any
// listed row's do; another task lists the post afresh.
// Bug: where a post has a second downloader in line, as on Instagram and Tumblr,
// it was asked for again.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  {
    name: "a site with one downloader for a post",
    site: "reddit",
    sub: "https://www.reddit.com/r/pics/",
    postLink: "https://www.reddit.com/r/pics/comments/1cd/two/",
    id: "1cd",
  },
  {
    name: "a site with two",
    site: "tumblr",
    sub: "https://someblog.tumblr.com/",
    postLink: "https://someblog.tumblr.com/post/7123456789/a-slug",
    id: "7123456789",
  },
])(
  "a walk takes a nested list its listing gave whole once with no request, in its own task and epoch only, whatever another probe kept, counting rows it left out, and its videos' entry probes too: $name",
  ({ site, sub, postLink, id }) =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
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
      // Neither is an account's page.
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
      expect(post.lists).toEqual([{ list: { site, id }, header: postHeader }]);
      expect(post.batches.map((b) => b.rows.map((r) => r.leadsTo))).toEqual([
        [{ site, id: `${id}#m2vid` }],
      ]);
      expect(post.batches.map((b) => b.unrecognized)).toEqual([1]);
      expect(yield* h.end).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { item: { site, id } } },
      });
      // Its video's entry probe is answered from the listing too.
      expect(yield* h.probe("a", postLink, { item: { site, id: `${id}#m2vid` } })).toEqual({
        _tag: "ended",
      });
      expect(yield* h.end).toMatchObject({
        e: { _tag: "done", value: { item: { site, id: `${id}#m2vid` } } },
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

// Bug: someone who joined the channel, as Arroxy asked, had to add the link
// again: the account it was refused with was never asked again.
it.effect(
  "a download whose account the site refused asks once more with it for each Try now, as after joining, and never by itself, across a restart too",
  () =>
    Effect.gen(function* () {
      const may = ["bob"];
      const site = yield* fixtureSiteOf([gated("members", may)]);
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      yield* h.push("fixture", [site.signIn("alice")]);
      const link = fixtureSite.link("members");
      const waits = {
        _tag: "hold",
        hold: { code: "sign_in", params: { why: "no_access" }, tryNow: true },
      };
      const asked = () => signedPaths(site).filter((x) => x.startsWith("/item/")).length;
      const probe = (tryAt?: number) =>
        Effect.andThen(
          TestClock.adjust("1 minute"),
          h.probe("a", link, tryAt === undefined ? {} : { tryAt }),
        );
      const before = yield* h.stamp;
      yield* probe(before);
      expect(yield* h.end).toMatchObject({ e: waits });
      expect(asked()).toBe(1);
      // By itself, and by a press older than the refusal, it asks nothing.
      expect(yield* probe()).toMatchObject(waits);
      expect(yield* probe(before)).toMatchObject(waits);
      yield* h.restart;
      expect(yield* probe(before)).toMatchObject(waits);
      expect(asked()).toBe(1);
      // Refused again, the press is spent.
      const first = yield* h.stamp;
      expect(yield* probe(first)).toEqual({ _tag: "started" });
      expect(yield* h.end).toMatchObject({ e: waits });
      expect(asked()).toBe(2);
      expect(yield* probe(first)).toMatchObject(waits);
      yield* h.restart;
      expect(yield* probe(first)).toMatchObject(waits);
      // Nor is one pressed before the refusal in a row an older core kept.
      yield* h.sql`UPDATE sites_identities SET why = json_remove(why, '$.refusedAt')`;
      expect(yield* probe(first)).toMatchObject(waits);
      expect(asked()).toBe(2);
      // The same account has joined since.
      may.push("alice");
      yield* probe(yield* h.stamp);
      expect(yield* h.end).toMatchObject({ e: { _tag: "done" } });
    }),
);

// A download at a site with no rule whose account was refused by `wall`, then
// tried again with it, which the site answers with `answer`.
const triedAgain = (wall: "members" | "age", answer: DownloaderClass) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const link = "https://example.org/a";
    const code = wall === "members" ? "members_only" : "age_restricted";
    const sid = { name: "sid", value: "v", domain: ".example.org", path: "/" };
    yield* h.push("example.org", [sid], "a browser");
    for (const signedIn of [false, true]) {
      yield* TestClock.adjust("1 minute");
      yield* h.probe("a", link);
      const c = yield* h.call;
      expect(c.run.cookies !== undefined).toBe(signedIn);
      yield* h.finish(c, {
        error: { _tag: "engine_error", code, class: { _tag: "wall", reason: wall } },
      });
    }
    yield* TestClock.adjust("1 minute");
    const tryAt = yield* h.stamp;
    expect(yield* h.probe("a", link, { tryAt })).toEqual({ _tag: "started" });
    const { e } = yield* h.finish(yield* h.call, { error: failing(answer) });
    return { ...h, e, offered: h.probe("a", link, { tryAt }) };
  });

// The refusal such a try passed holds nothing after: turned away as a
// connection, the download goes on with the account when its time comes.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["members", "age"] as const)(
  "a download tried again with an account the site refused for its %s goes on with it at its time where the site then turns the connection away",
  (wall) =>
    Effect.gen(function* () {
      const h = yield* triedAgain(wall, { _tag: "downloader", why: "turned_away" });
      expect(h.e).toMatchObject({ _tag: "hold", hold: { code: "turned_away" } });
      yield* TestClock.adjust("31 minutes");
      expect(yield* h.offered).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
    }),
);

it.effect(
  "a download tried again with an account the site refused, and taken for a bot, waits for the person again",
  () =>
    Effect.gen(function* () {
      const h = yield* triedAgain("members", { _tag: "downloader", why: "bot_check" });
      const waits = { _tag: "hold", hold: { code: "sign_in", tryNow: true } };
      expect(h.e).toMatchObject(waits);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.offered).toMatchObject(waits);
    }),
);

// Bug: a site that refused every request, signed in too, read as one that
// refused the account, and the wait for another never ended by itself.
const awaySignedIn = Effect.gen(function* () {
  const site = yield* fixtureSiteOf([fixtureSite.item("a")]);
  const h = yield* setup;
  h.set.route = viaProxy(site);
  const alice = site.signIn("alice");
  yield* h.push("fixture", [alice]);
  const away = failing({ _tag: "downloader", why: "turned_away" });
  const signedIn = () =>
    Effect.gen(function* () {
      const c = yield* h.call;
      expect(c.run.cookies).toBeDefined();
      return (yield* h.finish(c, { error: away })).e as { hold: Hold };
    });
  const offered = h.probe("a", fixtureSite.link("a"));
  // Signed out first, then switched to the account in the same step.
  const first = () =>
    Effect.gen(function* () {
      yield* offered;
      const signedOut = yield* h.call;
      expect(signedOut.run.cookies).toBeUndefined();
      yield* Deferred.fail(signedOut.end, away);
      return yield* signedIn();
    });
  return { ...h, site, alice, signedIn, offered, first };
});
const awayWait = { code: "turned_away", params: { site: "fixture" } };

it.effect(
  "a site that turns the connection away signed in too, while it still knows the account, is tried again after half an hour with that account; signed out there meanwhile, the download waits for a new sign-in, asked once whether it still is",
  () =>
    Effect.gen(function* () {
      const h = yield* awaySignedIn;
      const { hold } = yield* h.first();
      expect(hold).toMatchObject(awayWait);
      expect(hold.until! - hold.since).toBe(30 * 60 * S);
      yield* TestClock.adjust("30 minutes");
      h.site.signOut(h.alice);
      yield* h.offered;
      const before = h.site.requests.length;
      expect(yield* h.signedIn()).toMatchObject({
        hold: { code: "sign_in", params: { why: "expired" } },
      });
      expect(h.site.requests.length - before).toBe(1);
    }),
);

it.effect(
  "a download its site turned away signed in goes out at once with another account, never for the same one's rotated cookies",
  () =>
    Effect.gen(function* () {
      const h = yield* awaySignedIn;
      const { hold } = yield* h.first();
      yield* TestClock.adjust("1 minute");
      yield* h.push("fixture", [
        h.alice,
        { name: "rotating", value: "2", domain: ".fixture.test", path: "/" },
      ]);
      expect(yield* h.offered).toMatchObject({ _tag: "hold", hold: awayWait });
      h.keys.length = 0;
      yield* h.push("fixture", [h.site.signIn("bob")]);
      expect(woke(h.keys, { _tag: "hold", hold } as never)).toBe(true);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.offered).toEqual({ _tag: "started" });
      expect(yield* h.signedIn()).toMatchObject({ hold: awayWait });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.offered).toMatchObject({ _tag: "hold", hold: awayWait });
    }),
);

it.effect(
  "a site that turns the connection away signed in and doesn't say whether it still knows the account is waited for too, as is one there is no way to ask, which offers signing in again",
  () =>
    Effect.gen(function* () {
      const h = yield* awaySignedIn;
      h.site.silence(true);
      expect(yield* h.first()).toMatchObject({ hold: awayWait });
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const ends = Effect.gen(function* () {
        yield* h.probe("b", "https://example.org/b");
        const { e } = yield* h.finish(yield* h.call, {
          error: failing({ _tag: "downloader", why: "turned_away" }),
        });
        yield* TestClock.adjust("1 minute");
        return e;
      });
      yield* ends;
      expect(yield* ends).toMatchObject({
        hold: { code: "turned_away", params: { site: "example.org", signIn: true } },
      });
    }),
);

// Bug: a removed post, which TikTok refuses in the words it has for a network
// it turns away, was asked for again without end once signed in.
it.effect(
  "an item its site turns away signed in too, in words that have a failure of their own, ends with that failure instead of waiting for the site",
  () =>
    Effect.gen(function* () {
      const h = yield* awaySignedIn;
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const ends = Effect.gen(function* () {
        yield* h.probe("b", "https://example.org/b");
        const { e } = yield* h.finish(yield* h.call, {
          error: {
            ...failing({ _tag: "downloader", why: "turned_away" }),
            code: "restricted_here",
          } as DownloaderError,
        });
        yield* TestClock.adjust("1 minute");
        return e;
      });
      yield* ends;
      expect(yield* ends).toMatchObject({
        _tag: "failed",
        failure: { code: "restricted_here", params: { site: "example.org" } },
      });
    }),
);

// Bug: signed out, the same post was asked for again every few hours, and
// read as a refused network.
it.effect(
  "signed out, a post its site refuses as removed or closed to this network ends saying so, offering a sign-in, one a list added too, and with the site's sign-in Off",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      const refused = {
        error: {
          ...failing({ _tag: "downloader", why: "turned_away" }),
          code: "gone_or_closed",
        } as DownloaderError,
      };
      const ends = {
        e: {
          _tag: "failed",
          failure: { code: "gone_or_closed", params: { site: "example.org", signIn: true } },
        },
      };
      expect(yield* h.tries("a", refused)).toMatchObject(ends);
      expect(yield* h.tries("list", refused, { fromList: "walk" })).toMatchObject(ends);
      h.signInSettings.mode = "off";
      expect(yield* h.tries("b", refused)).toMatchObject(ends);
      // Another refusal of the connection still waits for the site.
      expect(yield* h.tries("c", h.away)).toMatchObject({ e: { _tag: "hold" } });
    }),
);

// Bug: each post of a profile its site refused signed in too asked it again
// with the person's account, until that account's hour was spent.
const refusedList = Effect.gen(function* () {
  const h = yield* awaySignedIn;
  const away = failing({ _tag: "downloader", why: "turned_away" });
  const byName = { ...away, code: "gone_or_closed" } as DownloaderError;
  const looks = (task: string, x: Parameters<typeof h.probe>[2]) =>
    Effect.andThen(
      TestClock.adjust("1 minute"),
      h.probe(task, fixtureSite.link(task), { fromList: "walk", ...x }),
    );
  // Looks up an entry its site refuses signed out as `refusal` says: its end,
  // or, asked signed in too, `then` as what that try gets.
  const looksUp = (
    task: string,
    refusal: DownloaderError,
    then: Parameters<typeof h.finish>[1],
    x: Parameters<typeof h.probe>[2] = {},
  ) =>
    Effect.gen(function* () {
      expect(yield* looks(task, x)).toEqual({ _tag: "started" });
      const signedOut = yield* h.call;
      expect(signedOut.run.cookies).toBeUndefined();
      yield* Deferred.fail(signedOut.end, refusal);
      const next = yield* Effect.raceFirst(h.call, h.end);
      if (!("run" in next)) return { signedIn: false, e: next.e };
      expect(next.run.cookies).toBeDefined();
      return { signedIn: true, e: (yield* h.finish(next, then)).e };
    });
  const signedInAll = (
    tasks: ReadonlyArray<string>,
    x: Parameters<typeof h.probe>[2] = {},
    refusal = byName,
  ) =>
    Effect.map(
      Effect.forEach(tasks, (t) => looksUp(t, refusal, { error: refusal }, x)),
      (all) => all.map((r) => r.signedIn),
    );
  const opens = { ok: probed(fixtureSite.link("a")) };
  return { ...h, opens, away, byName, looksUp, signedInAll };
});

it.effect(
  "once its site refuses three of a list's posts in a row signed in too, the rest end as signed out, offering a Retry signed in, which asks with the account for three more; another list, a person's own link and a post the account opens ask with it anew",
  () =>
    Effect.gen(function* () {
      const h = yield* refusedList;
      expect(yield* h.signedInAll(["a", "b", "c", "d"])).toEqual([true, true, true, false]);
      expect((yield* h.looksUp("e", h.byName, h.opens)).e).toEqual({
        _tag: "failed",
        failure: { code: "gone_or_closed", params: { site: "fixture", signIn: true } },
      });
      // One press on all of them.
      yield* TestClock.adjust("1 minute");
      const retry = { epoch: 2, retriedAt: yield* h.stamp };
      expect(yield* h.signedInAll(["d", "e", "a", "b"], retry)).toEqual([true, true, true, false]);
      expect(yield* h.signedInAll(["f"], { fromList: "another" })).toEqual([true]);
      expect(yield* h.signedInAll(["g"], { fromList: undefined })).toEqual([true]);
      // One of the pressed the account opens, and the list goes on with it.
      const again = { epoch: 3, retriedAt: yield* h.stamp };
      expect(yield* h.looksUp("d", h.byName, h.opens, again)).toMatchObject({
        e: { _tag: "done" },
      });
      expect(yield* h.signedInAll(["h"])).toEqual([true]);
    }),
);

// A list's posts outrun their account, whose requests go further apart, so many
// wait for their turn with it by the time the site's answers are in.
const switchedList = Effect.gen(function* () {
  const h = yield* setup;
  // A second between the site's requests, three between the account's.
  yield* h.otherSites({ pause: 1000 });
  yield* h.push("example.org", [{ name: "sid", value: "v", domain: ".example.org", path: "/" }]);
  const away = failing({ _tag: "downloader", why: "turned_away" });
  const byName = { ...away, code: "gone_or_closed" } as DownloaderError;
  const offer = (task: string, x: Parameters<typeof h.probe>[2] = {}) =>
    h.probe(task, `https://example.org/${task}`, { fromList: "walk", ...x });
  // Each refused signed out, then waiting for its turn with the account.
  const switched = (tasks: ReadonlyArray<string>, refusal: DownloaderError) =>
    Effect.forEach(tasks, (task) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("10 seconds");
        expect(yield* offer(task)).toEqual({ _tag: "started" });
        const c = yield* h.call;
        expect(c.run.cookies).toBeUndefined();
        expect((yield* h.finish(c, { error: refusal })).e).toMatchObject({
          hold: { code: "pacing" },
        });
      }),
    );
  // Its turn with the account, which gets `then`.
  const asks = (
    task: string,
    then: Parameters<typeof h.finish>[1],
    x: Parameters<typeof h.probe>[2] = {},
  ) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("10 seconds");
      expect(yield* offer(task, x)).toEqual({ _tag: "started" });
      const c = yield* h.call;
      expect(c.run.cookies).toBeDefined();
      return (yield* h.finish(c, then)).e;
    });
  return { ...h, away, byName, offer, switched, asks };
});

it.effect(
  "a list's posts waiting for their turn with the account end without it once it is refused three others in a row, but for one it opened before",
  () =>
    Effect.gen(function* () {
      const h = yield* switchedList;
      yield* h.switched(["a", "b", "c", "d", "e", "f"], h.byName);
      const opens = { ok: probed("https://example.org/a") };
      expect(yield* h.asks("a", opens)).toMatchObject({ _tag: "done" });
      for (const task of ["b", "c", "d"])
        expect(yield* h.asks(task, { error: h.byName })).toMatchObject({ _tag: "failed" });
      for (const task of ["e", "f"]) {
        expect(yield* h.offer(task)).toEqual({ _tag: "ended" });
        expect((yield* h.end).e).toMatchObject({
          failure: { code: "gone_or_closed", params: { signIn: true } },
        });
      }
      // Its links run out, so it is looked up again.
      yield* TestClock.adjust("1 day");
      expect(yield* h.asks("a", opens)).toMatchObject({ _tag: "done" });
      // So does the entry's own download, looked up apart from its list's walk.
      yield* TestClock.adjust("1 day");
      const own = h.probe("own", "https://example.org/a", { fromList: "walk" });
      expect(yield* own).toEqual({ _tag: "started" });
      expect((yield* h.finish(yield* h.call, { error: h.byName })).e).toMatchObject({
        hold: { code: "pacing" },
      });
      yield* TestClock.adjust("10 seconds");
      expect(yield* own).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a bot check sends no post on to an account its list learned is no help, and closes no account whose sign-in has ended",
  () =>
    Effect.gen(function* () {
      const bot = failing({ _tag: "downloader", why: "turned_away", bot: true });
      const h = yield* refusedList;
      expect(yield* h.signedInAll(["a", "b", "c"])).toEqual([true, true, true]);
      expect(yield* h.looksUp("d", bot, h.opens)).toMatchObject({
        signedIn: false,
        e: { hold: { code: "turned_away", params: { bot: true } } },
      });

      const o = yield* awaySignedIn;
      yield* o.offered;
      yield* Deferred.fail((yield* o.call).end, bot);
      const signedIn = yield* o.call;
      expect(signedIn.run.cookies).toBeDefined();
      o.site.signOut(o.alice);
      expect(yield* o.finish(signedIn, { error: bot })).toMatchObject({
        e: { hold: { code: "sign_in" } },
      });
      const { connections } = yield* o.sites.gate("fixture");
      expect(connections.flatMap((c) => c.closedAccounts.map((x) => x.account))).toEqual([
        "anonymous",
      ]);
    }),
);

it.effect(
  "a post its site turned away with the account isn't asked for sooner as the site renews that account's cookies",
  () =>
    Effect.gen(function* () {
      const h = yield* switchedList;
      const waits = { _tag: "hold", hold: { code: "turned_away" } };
      yield* h.switched(["a"], h.away);
      expect(yield* h.asks("a", { error: h.away })).toMatchObject(waits);
      const cookie = { domain: ".example.org", path: "/" };
      yield* h.push("example.org", [
        { name: "sid", value: "v", ...cookie },
        { name: "seen", value: "today", ...cookie },
      ]);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.offer("a")).toMatchObject(waits);
    }),
);

it.effect(
  "a list's posts aren't asked for sooner as the site renews the cookies of an account that was no help to it, once three refused signed out closed the site, through a restart too",
  () =>
    Effect.gen(function* () {
      const h = yield* refusedList;
      yield* h.signedInAll(["a", "b", "c"]);
      for (const t of ["d", "e", "f"]) yield* h.looksUp(t, h.away, h.opens);
      for (const [i, t] of ["g", "h", "i"].entries()) {
        if (i === 1) yield* h.restart;
        yield* h.push("fixture", [
          h.alice,
          { name: "seen", value: String(i), domain: ".fixture.test", path: "/" },
        ]);
        yield* h.sites.signInChanged("fixture", false);
        yield* TestClock.adjust("1 minute");
        expect(yield* h.probe(t, fixtureSite.link(t), { fromList: "walk" })).toMatchObject({
          hold: { code: "turned_away" },
        });
      }
    }),
);

it.effect(
  "a site that turns away three posts in a row with the account too closes that account's look-ups, and one alone tries it when its time comes",
  () =>
    Effect.gen(function* () {
      const h = yield* switchedList;
      const waits = { _tag: "hold", hold: { code: "turned_away" } };
      yield* h.switched(["a", "b", "c", "d", "e"], h.away);
      for (const task of ["a", "b", "c"])
        expect(yield* h.asks(task, { error: h.away })).toMatchObject(waits);
      expect(yield* h.offer("d")).toMatchObject(waits);
      yield* TestClock.adjust("30 minutes");
      expect(yield* h.offer("d")).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
      expect(yield* h.offer("e")).toMatchObject({ hold: { code: "after_trial" } });
    }),
);

// Anonymously a private playlist reads like one that never existed, so
// on a site whose sign-in rule says a private item can look missing (YouTube)
// the task's own probe that ends gone is tried once signed in.
const youtubeSid = { name: "SID", value: "v", domain: ".youtube.com", path: "/" };

// A YouTube Music album read in full, whose tracks YouTube calls gone to
// anyone signed out, as it does where it offers them to an account alone.
const goneAlbum = Effect.gen(function* () {
  const h = yield* setup;
  yield* h.push("youtube", [youtubeSid]);
  h.signInSettings.use = "better";
  const gone = { _tag: "gone" } as const;
  const album = "https://music.youtube.com/playlist?list=OLAK5uy_album";
  yield* h.probe("album", album, { walk: walkOf([]).walk });
  const listing = yield* h.call;
  const header: ListHeader = { link: album, kind: "album", newestFirst: false };
  yield* (listing.report as ProbeReport).list(header);
  yield* h.finish(listing, {
    ok: {
      _tag: "probed",
      probed: { offer: { ...offerOf(album), list: header }, data: {} },
      appliedAtSite: [],
    },
  });
  // A track as the walk's entry, or as a download the list added, under
  // either of the links an album gives its tracks.
  const track = (id: string, n: number) => {
    const link = n % 3 === 0 ? watchLink(id) : watchLink(id).replace("www.", "music.");
    const probe =
      n % 2 === 0 ? h.probe("album", link, { on: id }) : h.probe(id, link, { fromList: "album" });
    return { link, probe };
  };
  // Asks for it signed out, and says what follows its gone.
  const signedOut = (t: ReturnType<typeof track>) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("1 minute");
      expect(yield* t.probe).toEqual({ _tag: "started" });
      const first = yield* h.call;
      expect(first.run.cookies).toBeUndefined();
      return (yield* h.finish(first, { error: gone })).e;
    });
  // Its turn with the account, once the pacing lets it go.
  const signedIn = (t: ReturnType<typeof track>) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("1 minute");
      expect(yield* t.probe).toEqual({ _tag: "started" });
      const c = yield* h.call;
      expect(c.run.cookies).toBeDefined();
      return c;
    });
  const waits = { _tag: "hold", hold: { code: "pacing" } };
  return { ...h, gone, track, signedOut, signedIn, waits };
});

it.effect(
  "with a better file chosen, every track of a YouTube Music album that only the account may play comes signed in, however many there are, in the list and as a download",
  () =>
    Effect.gen(function* () {
      const h = yield* goneAlbum;
      for (let n = 0; n < 14; n++) {
        const t = h.track(`t${n}`, n);
        expect(yield* h.signedOut(t), `track ${n}`).toMatchObject(h.waits);
        const c = yield* h.signedIn(t);
        expect((yield* h.finish(c, { ok: probed(t.link) })).e).toMatchObject({ _tag: "done" });
      }
    }),
);

it.effect(
  "a YouTube Music list stops asking the account for missing tracks once four in a row are gone signed in too, not counting a request that got no answer or was stopped for its silence",
  () =>
    Effect.gen(function* () {
      const h = yield* goneAlbum;
      const misses = (from: number, count: number) =>
        Effect.gen(function* () {
          for (let n = from; n < from + count; n++) {
            const t = h.track(`m${n}`, n);
            expect(yield* h.signedOut(t), `track ${n}`).toMatchObject(h.waits);
            expect((yield* h.finish(yield* h.signedIn(t), { error: h.gone })).e).toEqual(h.gone);
          }
        });
      yield* misses(0, 3);
      const found = h.track("found", 3);
      expect(yield* h.signedOut(found)).toMatchObject(h.waits);
      for (const error of [
        failing({ _tag: "backoff", noAnswer: true }),
        failing({ _tag: "downloader", why: "too_slow" }),
      ])
        expect((yield* h.finish(yield* h.signedIn(found), { error })).e).toMatchObject({
          _tag: "hold",
        });
      const ok = { ok: probed(found.link) };
      expect((yield* h.finish(yield* h.signedIn(found), ok)).e).toMatchObject({ _tag: "done" });
      yield* misses(4, 3);
      // Two more wait for the account when the fourth in a row ends the asking.
      const [last, waiting] = [h.track("last", 7), h.track("waiting", 8)];
      for (const t of [last, waiting]) expect(yield* h.signedOut(t)).toMatchObject(h.waits);
      expect((yield* h.finish(yield* h.signedIn(last), { error: h.gone })).e).toEqual(h.gone);
      yield* TestClock.adjust("1 minute");
      yield* waiting.probe;
      expect(yield* Effect.raceFirst(h.call, h.end)).toMatchObject({ e: h.gone });
      expect(yield* h.signedOut(h.track("after", 9))).toEqual(h.gone);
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
      h.signInSettings.use = "better";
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
        { link: watchLink("l"), fromList: "walk" },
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

// Bug: it went on waiting for a sign-in after the prompt was answered.
it.effect(
  "an item found gone, given no download, or refused as removed, while the system asks to unlock the browser's sign-ins waits until it is answered, then ends so when they hold none for its site, and goes out with one they hold, waiting for another once that one is gone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.signInSettings.browser = { name: "firefox" };
      h.signInSettings.mode = "browser";
      const heldForSignIn = { _tag: "hold", hold: { code: "sign_in" } };
      // `task`'s item, found gone, or ended by `end`, while the prompt is open,
      // once the browser it is answered for turns out to hold `cookies`.
      const answered = (
        task: string,
        link: string,
        cookies: ReadonlyArray<Cookie>,
        end: DownloaderError = { _tag: "gone" },
      ) =>
        Effect.gen(function* () {
          const gate = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
          h.browser.gate = gate;
          h.browser.cookies = cookies;
          yield* h.probe(task, link);
          yield* Deferred.fail((yield* h.call).end, end);
          yield* Deferred.await(gate.entered);
          yield* TestClock.adjust("10 seconds");
          const { e } = yield* h.end;
          expect(e).toMatchObject(heldForSignIn);
          const got = yield* Deferred.make<void>();
          const [signedIn, said] = (e as { hold: Hold }).hold.keys;
          h.emitted.next = { key: (cookies.length === 0 ? said : signedIn)!, got };
          yield* Deferred.succeed(gate.go, undefined);
          yield* Deferred.await(got);
          delete h.browser.gate;
          return yield* h.probe(task, link);
        });
      expect(yield* answered("a", watchLink("g"), [])).toEqual({ _tag: "ended" });
      expect(yield* h.end).toMatchObject({ e: { _tag: "gone" } });
      yield* TestClock.adjust("2 minutes");
      expect(yield* answered("c", watchLink("c"), [], saying("Not here"))).toEqual({
        _tag: "ended",
      });
      expect(yield* h.end).toMatchObject({
        e: { failure: { code: "site_answered", params: { said: "Not here", signIn: true } } },
      });
      yield* TestClock.adjust("2 minutes");
      const closed = {
        ...failing({ _tag: "downloader", why: "turned_away" }),
        code: "gone_or_closed",
      } as DownloaderError;
      expect(yield* answered("d", watchLink("d"), [], closed)).toEqual({ _tag: "ended" });
      expect(yield* h.end).toMatchObject({
        e: { failure: { code: "gone_or_closed", params: { signIn: true } } },
      });
      yield* TestClock.adjust("2 minutes");
      const hidden = watchLink("h");
      expect(yield* answered("b", hidden, [youtubeSid])).toEqual({ _tag: "started" });
      const c = yield* h.call;
      expect(c.run.cookies).toBeDefined();
      yield* h.finish(c, { ok: probed(hidden) });
      h.browser.cookies = [];
      yield* TestClock.adjust("2 minutes");
      expect(yield* h.probe("b", hidden)).toMatchObject(heldForSignIn);
    }),
);

// Bug: a private video, which the site says is there, read as removed.
it.effect(
  "an item the site says is private waits for an account that can see it, then for another one, where a person added its link; a list's entry, a download a list added and one at a site with no sign-in end gone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const isPrivate = { error: { _tag: "gone", private: true } } as const;
      const ends = Effect.gen(function* () {
        const { e } = yield* h.finish(yield* h.call, isPrivate);
        yield* TestClock.adjust("1 minute");
        return e;
      });
      const waits = (why: string) => ({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "example.org", why } },
      });
      yield* h.probe("a", "https://example.org/a");
      expect(yield* ends).toMatchObject(waits("private"));
      yield* h.sites.probe(
        { task: "walk", epoch: 1, kind: "probe", on: "entry" },
        { link: "https://example.org/e" },
        h.onEnd("walk"),
        0,
        undefined,
      );
      expect(yield* ends).toEqual({ _tag: "gone" });
      yield* h.sites.probe(
        { task: "listed", epoch: 1, kind: "probe" },
        { link: "https://example.org/l", fromList: "walk" },
        h.onEnd("listed"),
        0,
        undefined,
      );
      expect(yield* ends).toEqual({ _tag: "gone" });
      yield* h.probe("p", "https://bsky.app/profile/someone.bsky.social/post/3l6oveex3ii2l");
      expect(yield* ends).toEqual({ _tag: "gone" });
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      yield* h.probe("a", "https://example.org/a");
      expect(yield* ends).toMatchObject(waits("refused"));
    }),
);

// Bug: its look-up was made again without end, as the two hosts' routes always differ.
it.effect(
  "with one host sent around the proxy, a link there whose item's own link isn't is fetched after its look-up, on its own link's route",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [asked, own] = ["https://example.org/a", "https://www.example.org/a"];
      const proxy: Route = { _tag: "proxy", url: "http://proxy.test:1" };
      h.set.route = proxy;
      h.set.routeOf = (link) =>
        new URL(link).host === "example.org" ? { _tag: "direct" } : undefined;
      yield* h.probe("a", asked);
      const { e } = yield* h.finish(yield* h.call, { ok: probed(own) });
      const data = (e as { _tag: "done"; value: Probed }).value.fetchData;
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("a", "example.org", data)).toEqual({ _tag: "started" });
      expect((yield* h.call).route).toEqual(proxy);
    }),
);

// Bug: as the test before it, for a post whose video goes to the video downloader.
it.effect(
  "with one host sent around the proxy, a post there whose video another downloader takes is fetched after its look-up, on its own link's route",
  () =>
    Effect.gen(function* () {
      const h = yield* handOffSetup;
      const proxy: Route = { _tag: "proxy", url: "http://proxy.test:1" };
      h.set.route = proxy;
      h.set.routeOf = (link) =>
        new URL(link).host === "www.x.com" ? { _tag: "direct" } : undefined;
      const asked = "https://www.x.com/jo/status/11";
      yield* h.probe("a", asked);
      yield* h.finish(yield* h.gdl, { ok: withHandOff(post) });
      yield* TestClock.adjust("1 minute");
      yield* h.probe("a", asked);
      const { e } = yield* h.finish(yield* h.ytd, { ok: probed(handOffTo.link) });
      const data = (e as { _tag: "done"; value: Probed }).value.fetchData;
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("a", "x", data)).toEqual({ _tag: "started" });
      expect((yield* h.ytd).route).toEqual(proxy);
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

// Bug: such a fetch waited for a sign-in, got it, and went out signed out
// again, since a fetch goes out as its data's probe did.
it.effect(
  "a fetch refused signed out, whose item was already refused signed in, has the item probed again, which waits for another sign-in and goes out with it; an extra's waits itself, so its download goes on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const linkOf = (task: string) => `https://example.org/${task}`;
      const refused = { error: failing({ _tag: "downloader", why: "refused" }) } as const;
      const push = (value: string) =>
        h.push("example.org", [{ name: "sid", value, domain: ".example.org", path: "/" }]);
      h.signInSettings.use = "always";
      yield* push("v");
      // Probed and fetched as `identity`, the fetch refused: how it ends.
      const refusedAs = (task: string, identity: string, role?: "extra") =>
        Effect.gen(function* () {
          const link = linkOf(task);
          expect(yield* h.probe(task, link)).toEqual({ _tag: "started" });
          const ok = yield* h.finish(yield* h.call, { ok: probed(link) });
          const data = (ok.e as { value: Probed }).value.fetchData;
          expect(data.identity).toBe(identity);
          yield* TestClock.adjust("10 minutes");
          expect(
            yield* h.fetch(task, "example.org", data, role === undefined ? {} : { role }),
          ).toEqual({ _tag: "started" });
          const { e } = yield* h.finish(yield* h.call, refused);
          yield* TestClock.adjust("10 minutes");
          return e;
        });
      for (const task of ["a", "b"])
        expect(yield* refusedAs(task, "signed_in")).toMatchObject({ _tag: "reprobe" });
      expect(yield* refusedAs("b", "anonymous", "extra")).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in" },
      });
      expect(yield* refusedAs("a", "anonymous")).toMatchObject({ _tag: "reprobe" });
      expect(yield* h.probe("a", linkOf("a"))).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "example.org" } },
      });
      yield* push("w");
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", linkOf("a"))).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
    }),
);

// Bug: a look-up's tool slept 40 s between its own requests, so a Mix took
// minutes to look up.
it.effect(
  "a person's first 3 look-ups skip the site's pause and the rest wait it out, each pause with none sent gives one back, and their downloader waits a third as long between its own requests",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 20 } });
      const add = (task: string, click = true) =>
        h.probe(task, `https://example.org/${task}`, click ? { lookUp: true } : {});
      const goes = (task: string, click = true) =>
        Effect.gen(function* () {
          expect(yield* add(task, click)).toEqual({ _tag: "started" });
          return yield* h.call;
        });
      const first = yield* goes("a");
      expect(yield* first.run.spacing.get).toBeCloseTo(2800 / 3);
      yield* goes("b");
      yield* goes("c");
      const held = { _tag: "hold", hold: { code: "pacing", params: { cap: false } } };
      expect(yield* add("d")).toMatchObject({ ...held, hold: { until: 3 * S } });
      yield* TestClock.adjust("3 seconds");
      const queued = yield* goes("e", false);
      expect(yield* queued.run.spacing.get).toBe(2800);
      expect(yield* add("d")).toMatchObject(held);
      yield* TestClock.adjust("6 seconds");
      yield* goes("d");
      expect(yield* add("f")).toMatchObject(held);
    }),
);

// Bug: one came back for each pause of the site, so a long paste asked as the
// account three at a time, at three times the account's pace.
it.effect(
  "as an account, a person's look-ups that skip the pause come back one for each pause of the account's own, a restart giving none back",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 20 } });
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const add = (task: string) => h.probe(task, `https://example.org/${task}`, { lookUp: true });
      const goes = (task: string) =>
        Effect.gen(function* () {
          expect(yield* add(task)).toEqual({ _tag: "started" });
          expect((yield* h.call).run.cookies).toBeDefined();
        });
      for (const task of ["a", "b", "c"]) yield* goes(task);
      yield* h.restart;
      expect(yield* add("d")).toMatchObject({ _tag: "hold", hold: { code: "pacing" } });
      yield* TestClock.adjust("10 seconds");
      yield* goes("d");
      expect(yield* add("e")).toMatchObject({ _tag: "hold", hold: { code: "pacing" } });
      yield* TestClock.adjust("20 seconds");
      yield* goes("e");
      expect(yield* add("f")).toMatchObject({ _tag: "hold", hold: { code: "pacing" } });
    }),
);

it.effect(
  "a site whose files come from other servers has its downloads wait only for a place, never for the pause or the hour that hold its look-ups",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 5, network: 5 } });
      const link = (id: string) => `https://www.youtube.com/watch?v=${id.repeat(11)}`;
      yield* h.probe("a", link("a"));
      const data = (
        (yield* h.finish(yield* h.call, { ok: probed(link("a")) })).e as { value: Probed }
      ).value.fetchData;
      yield* h.sites.setLimits("youtube", undefined, { hour: 1 });
      expect(yield* h.probe("b", link("b"))).toMatchObject({
        hold: { code: "pacing", params: { cap: false, hour: true }, until: 3600 * S },
      });
      expect(yield* h.fetch("f1", "youtube", data)).toEqual({ _tag: "started" });
      expect(yield* h.fetch("f2", "youtube", data)).toEqual({ _tag: "started" });
      expect(yield* h.fetch("f3", "youtube", data)).toMatchObject({
        hold: { code: "pacing", params: { cap: true } },
      });
      expect(yield* h.sites.gate("youtube")).toMatchObject({
        atOnce: { used: 2, most: 2, own: 2 },
        hour: { used: 1, most: 1, own: 300 },
      });
    }),
);

it.effect(
  "a person's own numbers hold at once for those in line, asking less or more, and after a restart, and null gives Arroxy's back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const q = yield* queueOf(h, {
        a: "https://example.org/a",
        b: "https://example.org/b",
      });
      yield* q.add("a");
      yield* q.add("b");
      expect(q.code("b")).toBe("pacing");
      const a = yield* h.call;
      yield* h.sites.setLimits("example.org", undefined, { pause: 60_000, hour: 5 });
      yield* TestClock.adjust("30 seconds");
      yield* q.settle;
      expect(q.code("b")).toBe("pacing");
      yield* h.sites.setLimits("example.org", undefined, { pause: 20_000 });
      yield* q.settle;
      expect((yield* h.call).link).toBe("https://example.org/b");
      const { e } = yield* h.finish(a, { ok: probed(a.link) });
      const data = (e as { readonly value: Probed }).value.fetchData;
      yield* h.sites.setLimits("example.org", undefined, { atOnce: 1, pause: 0 });
      expect(yield* h.fetch("f1", "example.org", data)).toEqual({ _tag: "started" });
      const held = yield* h.fetch("f2", "example.org", data);
      expect(held).toMatchObject({ hold: { code: "pacing", params: { cap: true } } });
      const woken = yield* Effect.forkChild(h.wakes(held), { startImmediately: true });
      yield* h.sites.setLimits("example.org", undefined, { atOnce: 2 });
      yield* Fiber.join(woken);
      yield* h.sites.setLimits("example.org", undefined, { pause: 20_000 });
      yield* h.restart;
      const set = yield* h.sites.gate("example.org");
      expect(set).toMatchObject({
        atOnce: { most: 2, own: 2 },
        pause: { most: 20_000, own: 3000 },
        hour: { most: 5, own: 0 },
      });
      yield* h.sites.setLimits("example.org", undefined, { pause: null });
      expect(yield* h.sites.gate("example.org")).toMatchObject({
        pause: { most: 3000 },
        hour: { most: 5 },
      });
      yield* h.sites.setLimits("example.org", undefined, null);
      expect(yield* h.sites.gate("example.org")).toMatchObject({ hour: { most: 0 } });
    }),
);

// Bug: the next account took the last one's id, and its raised numbers with it.
it.effect(
  "an account's own numbers never let more run than the site's, and go once the sign-ins are reset, never on to the next account",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { network: 9 } });
      h.signInSettings.use = "always";
      const signIn = (value: string) =>
        h.push("example.org", [{ name: "sid", value, domain: ".example.org", path: "/" }]);
      yield* signIn("one");
      const data = yield* lookedUp(h);
      const { account, hour } = (yield* h.sites.gate("example.org")).accounts[0]!;
      yield* h.sites.setLimits("example.org", undefined, { atOnce: 1 });
      yield* h.sites.setLimits("example.org", account, { atOnce: 9, pause: 0, hour: 500 });
      expect(yield* h.fetch("a", "example.org", data)).toEqual({ _tag: "started" });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.fetch("b", "example.org", data)).toMatchObject({
        hold: { code: "pacing", params: { cap: true } },
      });
      yield* h.sites.forgetAccounts;
      yield* signIn("two");
      yield* h.probe("c", "https://example.org/c");
      const next = {
        atOnce: { most: 1, own: 2 },
        accounts: [{ atOnce: { own: 2 }, pause: { most: 9000 }, hour: { most: hour.own } }],
      };
      expect(yield* h.sites.gate("example.org")).toMatchObject(next);
      yield* h.restart;
      expect(yield* h.sites.gate("example.org")).toMatchObject(next);
    }),
);

it.effect(
  "an account's subtitles and pictures wait out its pause, where the site itself serves its files",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 9 } });
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const data = yield* lookedUp(h);
      const extra = (task: string) =>
        h.fetch(task, "example.org", data, { request: "subtitles", role: "extra" });
      expect(yield* extra("a")).toEqual({ _tag: "started" });
      yield* h.call;
      yield* TestClock.adjust("5 seconds");
      expect(yield* extra("b")).toMatchObject({
        hold: { code: "pacing", params: { cap: false } },
      });
      yield* TestClock.adjust("4 seconds");
      expect(yield* extra("b")).toEqual({ _tag: "started" });
    }),
);

// Each telling has a client read every one of thousands in line again.
it.effect(
  "those a full hour holds hear of it at most once a minute while it lets one go after another, always of the last change, and at once of a person's",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 99 } });
      yield* h.otherSites({ pause: 0, hour: 9 });
      const names = Array.from({ length: 30 }, (_, i) => `t${i}`);
      const q = yield* queueOf(
        h,
        Object.fromEntries(names.map((n) => [n, `https://example.org/${n}`])),
      );
      yield* Effect.forkChild(
        Effect.forever(Effect.flatMap(h.call, (c) => h.finish(c, { ok: probed(c.link) }))),
      );
      // The hour's 9 go 5 seconds apart, and so do the next 9 an hour later.
      for (const n of names) {
        yield* q.add(n);
        yield* TestClock.adjust("5 seconds");
      }
      yield* TestClock.adjust("55 minutes");
      yield* q.settle;
      h.told.length = 0;
      for (let seconds = 0; seconds < 5 * 60; seconds += 5) {
        yield* TestClock.adjust("5 seconds");
        yield* q.settle;
      }
      expect(q.code("t29")).toBe("pacing");
      expect((yield* h.sites.gate("example.org")).hour).toMatchObject({ used: 9 });
      expect(h.told.length).toBeGreaterThanOrEqual(2);
      expect(h.told.length).toBeLessThanOrEqual(3);
      // A person's own change is heard at once, each time.
      for (const hour of [8, 7]) {
        h.told.length = 0;
        yield* h.otherSites({ pause: 0, hour });
        expect(h.told).not.toEqual([]);
      }
    }),
);

// Bug: signed in anew, the same person's account was another to Arroxy, with
// Arroxy's own numbers and an empty hour.
it.effect(
  "once a site ended a sign-in, the next one there goes on with the account's own numbers and the hour it used, a restart between them too, as one account",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf(["a", "b"].map((id) => gated(id)));
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      h.signInSettings.use = "always";
      const old = site.signIn("alice");
      yield* h.push("fixture", [old]);
      yield* h.probe("a", fixtureSite.link("a"));
      yield* h.end;
      const [{ account } = { account: "" }] = (yield* h.sites.gate("fixture")).accounts;
      yield* h.sites.setLimits("fixture", account, { atOnce: 9, hour: 6 });
      site.signOut(old);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("b", fixtureSite.link("b"));
      expect(yield* h.end).toMatchObject({
        e: { hold: { code: "sign_in", params: { why: "expired" } } },
      });
      const { used } = (yield* h.sites.gate("fixture")).accounts[0]!.hour;
      expect(used).toBeGreaterThan(0);
      yield* h.restart;
      yield* h.push("fixture", [site.signIn("alice")]);
      const { accounts } = yield* h.sites.gate("fixture");
      expect(accounts).toMatchObject([
        { account, current: true, atOnce: { most: 9 }, hour: { used, most: 6 } },
      ]);
      expect(accounts).toHaveLength(1);
    }),
);

it.effect(
  "a sign-in that comes once the last one is gone, though the site never ended that, keeps to its hour and stricter numbers, and never to those raised for it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      h.signInSettings.use = "always";
      const cookies = (value?: string) =>
        h.push(
          "youtube",
          value === undefined ? [] : [{ name: "SID", value, domain: ".youtube.com", path: "/" }],
        );
      yield* cookies("one");
      yield* h.probe("a", "https://www.youtube.com/watch?v=aaaaaaaaaaa");
      yield* h.call;
      const { account, atOnce } = (yield* h.sites.gate("youtube")).accounts[0]!;
      yield* h.sites.setLimits("youtube", account, { atOnce: 9, hour: 6 });
      yield* cookies();
      yield* cookies("two");
      const { accounts } = yield* h.sites.gate("youtube");
      expect(accounts).toMatchObject([
        { account, atOnce: { most: atOnce.own }, hour: { used: 1, most: 6 } },
      ]);
      expect(accounts).toHaveLength(1);
    }),
);

// What a record's read of YouTube's gate says of its accounts, once what it left to save is saved.
const accountsRead = (h: Effect.Success<typeof setup>) =>
  Effect.tap(
    Effect.map(
      Effect.suspend(() => h.snapshot(h.sites.gate("youtube"))),
      (g) => g.accounts,
    ),
    () => TestClock.adjust("1 second"),
  );
const youtubeCookies = (h: Effect.Success<typeof setup>, all: Readonly<Record<string, string>>) =>
  h.push(
    "youtube",
    Object.entries(all).map(([name, value]) => ({
      name,
      value,
      domain: ".youtube.com",
      path: "/",
    })),
  );

// Bug: a read can't write, so the account's id was lost with the core, and all kept by it.
it.effect(
  "an account first seen by a read, even one cut off, keeps its own numbers over a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* youtubeCookies(h, { SID: "one" });
      yield* Effect.flip(h.snapshot(Effect.andThen(h.sites.gate("youtube"), Effect.fail("cut"))));
      const { account } = (yield* accountsRead(h))[0]!;
      yield* h.sites.setLimits("youtube", account, { hour: 6 });
      yield* h.restart;
      expect(yield* accountsRead(h)).toMatchObject([
        { account, current: true, hour: { most: 6, by: "person" } },
      ]);
    }),
);

// Bug: the numbers a read dropped came back with the next start.
it.effect(
  "numbers raised for an account, which a read drops as another may have signed in there, stay dropped over a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* youtubeCookies(h, { SID: "one" });
      const { account, atOnce } = (yield* h.sites.gate("youtube")).accounts[0]!;
      yield* h.sites.setLimits("youtube", account, { atOnce: 9, hour: 6 });
      yield* youtubeCookies(h, {});
      yield* youtubeCookies(h, { SID: "two" });
      const next = [{ account, atOnce: { most: atOnce.own }, hour: { most: 6 } }];
      expect(yield* accountsRead(h)).toMatchObject(next);
      // Its cookies change, which saves it as the account.
      yield* youtubeCookies(h, { SID: "two", HSID: "new" });
      yield* h.restart;
      const accounts = yield* accountsRead(h);
      expect(accounts).toMatchObject(next);
      expect(accounts[0]!.atOnce.by).toBeUndefined();
    }),
);

it.effect(
  "of two accounts in two sources, each has an hour and numbers of its own, and its next sign-in there goes on with them, whether the site ended the last or it was gone",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf(["a", "b"].map((id) => gated(id)));
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      h.signInSettings.use = "always";
      const old = site.signIn("alice");
      yield* h.push("fixture", [old]);
      yield* h.probe("a", fixtureSite.link("a"));
      yield* h.end;
      const current = Effect.map(h.sites.gate("fixture"), (g) =>
        g.accounts.find((a) => a.current === true),
      );
      const alice = (yield* current)!.account;
      yield* h.sites.setLimits("fixture", alice, { hour: 6 });
      const file = path.join(tempFolder("sites"), "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([site.signIn("bob")]));
      h.signInSettings.cookiesFile = file;
      site.signOut(old);
      yield* TestClock.adjust("1 minute");
      yield* h.probe("b", fixtureSite.link("b"));
      yield* h.end;
      const bob = (yield* current)!;
      expect(bob.account).not.toBe(alice);
      expect(bob.hour.by).toBeUndefined();
      const hers = { account: alice, hour: { most: 6, by: "person" } };
      yield* h.push("fixture", [site.signIn("alice")]);
      expect(yield* current).toMatchObject(hers);
      yield* h.push("fixture", []);
      expect(yield* current).toMatchObject({ account: bob.account });
      yield* h.push("fixture", [site.signIn("alice")]);
      expect(yield* current).toMatchObject(hers);
    }),
);

it.effect(
  "a sign-in that comes back after another went on with its account still has the account's hour and stricter numbers, and never those raised for the other",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const signIn = (value: string) => ({
        name: "SID",
        value,
        domain: ".youtube.com",
        path: "/",
        expires: 4_000_000_000,
      });
      const file = path.join(tempFolder("sites"), "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([signIn("bob")]));
      h.signInSettings.cookiesFile = file;
      yield* h.signIns.credential("youtube");
      const { account, atOnce } = (yield* h.sites.gate("youtube")).accounts[0]!;
      yield* h.sites.setLimits("youtube", account, { hour: 6 });
      delete h.signInSettings.cookiesFile;
      yield* h.signIns.credential("youtube");
      yield* h.push("youtube", [signIn("carol")]);
      expect((yield* h.sites.gate("youtube")).accounts).toMatchObject([{ account }]);
      yield* h.sites.setLimits("youtube", account, { atOnce: 9 });
      h.signInSettings.cookiesFile = file;
      yield* h.push("youtube", []);
      const { accounts } = yield* h.sites.gate("youtube");
      expect(accounts).toMatchObject([
        { account, current: true, atOnce: { most: atOnce.own }, hour: { most: 6 } },
      ]);
      expect(accounts).toHaveLength(1);
    }),
);

it.effect(
  "a site's late word that an old sign-in ended, once a new one took its place, leaves the account's numbers with the sign-ins after it",
  () =>
    Effect.gen(function* () {
      const site = yield* fixtureSiteOf(["a", "b", "late"].map((id) => gated(id)));
      const h = yield* setupWith({ slots: { probe: 9 } }, [fixture]);
      h.set.route = viaProxy(site);
      h.signInSettings.use = "always";
      const old = site.signIn("alice");
      yield* h.push("fixture", [old]);
      yield* h.probe("a", fixtureSite.link("a"));
      yield* h.end;
      const { account } = (yield* h.sites.gate("fixture")).accounts[0]!;
      yield* h.sites.setLimits("fixture", account, { hour: 6 });
      yield* TestClock.adjust("1 minute");
      const slow = yield* h.pauseNext;
      const late = yield* Effect.forkChild(h.probe("late", fixtureSite.link("late")), {
        startImmediately: true,
      });
      yield* Deferred.await(slow.entered);
      site.signOut(old);
      yield* h.probe("b", fixtureSite.link("b"));
      yield* h.end;
      yield* h.push("fixture", [site.signIn("alice")]);
      yield* Deferred.succeed(slow.go, undefined);
      yield* Fiber.join(late);
      expect(yield* h.end).toMatchObject({ task: "late" });
      yield* h.push("fixture", []);
      yield* h.push("fixture", [site.signIn("alice")]);
      const { accounts } = yield* h.sites.gate("fixture");
      expect(accounts).toMatchObject([{ account, hour: { most: 6 } }]);
      expect(accounts).toHaveLength(1);
    }),
);

it.effect(
  "an account an older version counted without keeping whose it was goes on with the hour it used where two sources are signed in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.signInSettings.use = "always";
      yield* fillHour(h.sql, "youtube", 0);
      yield* h.restart;
      const signIn = (value: string) => ({
        name: "SID",
        value,
        domain: ".youtube.com",
        path: "/",
        expires: 4_000_000_000,
      });
      const file = path.join(tempFolder("sites"), "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([signIn("two")]));
      h.signInSettings.cookiesFile = file;
      yield* h.push("youtube", [signIn("one")]);
      expect((yield* h.sites.gate("youtube")).accounts).toMatchObject([
        { account: "known", current: true, hour: { used: 40 } },
      ]);
    }),
);

it.effect(
  "an account's hour counts its look-ups on every connection, a site's those of everyone on one, and both outlast a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setupWith({ slots: { probe: 20 } });
      yield* h.otherSites({ pause: 0, hour: 3 });
      h.signInSettings.use = "always";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      const goes = (task: string) => h.probe(task, `https://example.org/${task}`);
      yield* goes("a");
      const { account } = (yield* h.sites.gate("example.org")).accounts[0]!;
      yield* h.sites.setLimits("example.org", account, { pause: 0, hour: 2 });
      h.set.route = { _tag: "proxy", url: "http://127.0.0.1:1" };
      yield* TestClock.adjust("1 minute");
      expect(yield* goes("b")).toEqual({ _tag: "started" });
      yield* h.restart;
      expect(yield* goes("c")).toMatchObject({ hold: { code: "pacing", until: 3600 * S } });
      expect(yield* h.sites.gate("example.org")).toMatchObject({
        hour: { used: 1, most: 3 },
        accounts: [{ account, hour: { used: 2, most: 2 } }],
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

it.effect(
  "a manifest that refuses SponsorBlock's or lrclib.net's address sends it no request",
  () =>
    Effect.gen(function* () {
      const { sites, set, step, onEnd, end, refusing } = yield* setup;
      const api = yield* proxiedSite;
      set.route = api.route;
      api.answers.push({ status: 200, body: [] });
      const refused = { _tag: "failed", failure: { code: "site_refused" } };
      refusing.patterns = ["fixture\\.test/sponsorblock", "fixture\\.test/lrclib"];
      yield* sites.segments(step("v", "fetch"), video, categories, onEnd("v"));
      expect(yield* end).toMatchObject({ task: "v", e: refused });
      yield* sites.lyrics(step("s", "fetch"), "fixture", Effect.succeed(aSong), false, onEnd("s"));
      expect(yield* end).toMatchObject({ task: "s", e: refused });
      expect(api.asked).toHaveLength(0);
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
      yield* h.otherSites({ pause: 1000 });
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
  "an input's link at a refused site is ignored, naming its site, read without its trackers, and so is one of a music service that serves only copy-protected songs, which nothing is asked of",
  () =>
    Effect.gen(function* () {
      const { sites, refusing } = yield* setup;
      refusing.patterns = ["example\\.org/drm/"];
      const ignored = { _tag: "ignored", code: "site_refused", params: { site: "example.org" } };
      expect(sites.asInput("https://example.org/drm/film")).toEqual(ignored);
      for (const link of ["https://open.spotify.com/playlist/37i9dQZF1DX?si=1", "spotify:track:4u"])
        expect(sites.asInput(link)).toEqual({
          _tag: "ignored",
          code: "copy_protected",
          params: { service: "Spotify" },
        });
      // Its other pages are no songs, and words are words.
      expect(sites.asInput("https://newsroom.spotify.com/a")).toMatchObject({ _tag: "link" });
      expect(sites.asInput("Spotify: best of 2024")).toMatchObject({ code: "not_a_link" });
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
  hears: Partial<Pick<Host, "answered">> = {},
) =>
  setupWith(undefined, (calls) => [{ ...fake(calls), siteProofs: true }], undefined, {
    ...hears,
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
        ["sites:minter:youtube", jsRuntimeRef, [bgutilsRef.files["minter"]]],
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

it.effect(
  "each YouTube answer told for the usage reports says whether a code was asked for and given, and another site's says nothing of one",
  () =>
    Effect.gen(function* () {
      const heard: Array<unknown> = [];
      const youtube = (id: string) => `https://www.youtube.com/watch?v=${id.repeat(11)}`;
      const core = (mode: "ready" | "fail") =>
        Effect.gen(function* () {
          const m = minterProcesses();
          m.state.mode = mode;
          const { probe, call, finish } = yield* proofSetup(m, undefined, {
            answered: (a) => Effect.sync(() => void heard.push([a.site, a.answer, a.siteProof])),
          });
          return (task: string, link: string, asks: boolean, why?: "bot_check") =>
            Effect.gen(function* () {
              yield* TestClock.adjust("10 seconds");
              yield* probe(task, link);
              const c = yield* call;
              if (asks) yield* c.run.siteProof!("visitor-1");
              yield* finish(
                c,
                why === undefined
                  ? { ok: probed(link) }
                  : { error: failing({ _tag: "downloader", why }) },
              );
            });
        });
      const turn = yield* core("ready");
      yield* turn("a", youtube("a"), true);
      yield* turn("b", youtube("b"), false);
      yield* turn("c", "https://example.org/c", false);
      yield* turn("d", youtube("d"), true, "bot_check");
      const unanswered = yield* core("fail");
      yield* unanswered("e", youtube("e"), true);
      expect(heard).toEqual([
        ["youtube", "ok", "sent"],
        ["youtube", "ok", "not_asked"],
        ["example.org", "ok", undefined],
        ["youtube", "bot_check", "sent"],
        ["youtube", "ok", "none"],
      ]);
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
  "the pictures old Arroxy's downloads had are asked for only when shown, on the route, one gone from its site is none, and a link learned here stays",
  () =>
    Effect.gen(function* () {
      const [old, newer] = [picture("old", 320), picture("new", 640)];
      const site = yield* fixtureSiteOf([
        pictured("one", [old]),
        pictured("seen", [old, newer]),
        pictured("gone", []),
      ]);
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      yield* h.probe("a", fixtureSite.link("seen"));
      yield* h.end;
      const key = (id: string) => ({ site: "fixture", id });
      const before = site.requests.length;
      yield* h.sites.noteOldThumbnails(
        ["one", "seen", "gone"].map((id) => ({
          item: key(id),
          url: `${fixtureSite.link(id)}/thumbnail/old`,
          at: 0,
        })),
      );
      expect(site.requests.length).toBe(before);
      expect(yield* h.sites.thumbnail(key("one"))).toEqual(served(old!));
      expect(yield* h.sites.thumbnail(key("seen"))).toEqual(served(newer!));
      expect(yield* h.sites.thumbnail(key("gone"))).toMatchObject({ _tag: "failed" });
      expect(shown(site, "seen", "old")).toBe(0);
    }).pipe(Effect.scoped),
);

it.effect(
  "an item's thumbnail is the one nearest at or above 480 px wide, else the widest, fetched once on the route however many ask at once, and kept across a restart, which a probed item's link survives too",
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
      // Two windows asking at once.
      const two = { site: "fixture", id: "two" };
      expect(
        yield* Effect.all([h.sites.thumbnail(two), h.sites.thumbnail(two)], { concurrency: 2 }),
      ).toEqual([served(narrow[0]!), served(narrow[0]!)]);
      expect(["a", "e", "b", "c", "d"].map((p) => shown(site, "one", p))).toEqual([0, 0, 0, 1, 0]);
      expect(shown(site, "two", "m")).toBe(1);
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

// Bug: as a share's redirect, a picture's stayed on the first host's route.
it.effect(
  "a thumbnail's redirect goes out on its own host's route, waits while that is down, and one that gave no picture is asked again once that changes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [around, proxy, other] = [yield* proxiedSite, yield* proxiedSite, yield* proxiedSite];
      const first = "http://fixture.test/t.jpg";
      const elsewhere = "http://slowskyfilms.video/t.jpg";
      h.set.route = proxy.route;
      h.set.routeOf = (link) => (new URL(link).host === "fixture.test" ? around.route : undefined);
      yield* probedWithPictures(h, "a", fixtureSite.link("one"), [
        { id: "t", width: 480, url: first },
      ]);
      const get = Effect.suspend(() => h.sites.thumbnail({ site: "fixture", id: "one" }));
      const moved = { status: 302, headers: { location: elsewhere } };
      around.answers.push(moved, moved, moved);
      h.set.route = { _tag: "proxy", url: "", computer: true };
      expect(yield* get).toMatchObject({ _tag: "hold", hold: { code: "system_proxy_down" } });
      h.set.route = proxy.route;
      proxy.answers.push({ status: 404 });
      expect(yield* get).toMatchObject({ _tag: "failed" });
      expect(proxy.asked).toEqual(["slowskyfilms.video/t.jpg"]);
      expect(yield* get).toMatchObject({ _tag: "failed" });
      expect(proxy.asked).toHaveLength(1);
      h.set.route = other.route;
      const p = picture("t", 480);
      other.answers.push({
        status: 200,
        raw: Buffer.from(p.bytes),
        headers: { "content-type": p.type },
      });
      expect(yield* get).toEqual(served(p));
      expect(around.asked).toHaveLength(3);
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
  "a picture its site no longer has is asked for once while the core runs, one whose connection broke at the next ask, and after breaking twice in a row, ten minutes later",
  () =>
    Effect.gen(function* () {
      const p = picture("old", 480);
      const site = yield* fixtureSiteOf([
        pictured("gone", []),
        pictured("once", [p]),
        pictured("cut", [p]),
      ]);
      const h = yield* setupWith(undefined, [fixture]);
      h.set.route = viaProxy(site);
      const key = (id: string) => ({ site: "fixture", id });
      yield* h.sites.noteOldThumbnails(
        ["gone", "once", "cut"].map((id) => ({
          item: key(id),
          url: `${fixtureSite.link(id)}/thumbnail/old`,
          at: 0,
        })),
      );
      const failed = { _tag: "failed" };
      const breaks = (id: string) =>
        site.misbehave(`/item/${id}/thumbnail/old`, { _tag: "drop", at: 100 });
      for (let i = 0; i < 2; i++)
        expect(yield* h.sites.thumbnail(key("gone"))).toMatchObject(failed);
      breaks("once");
      expect(yield* h.sites.thumbnail(key("once"))).toMatchObject(failed);
      expect(yield* h.sites.thumbnail(key("once"))).toEqual(served(p));
      for (let i = 0; i < 2; i++) {
        breaks("cut");
        expect(yield* h.sites.thumbnail(key("cut"))).toMatchObject(failed);
      }
      expect(yield* h.sites.thumbnail(key("cut"))).toMatchObject(failed);
      expect([shown(site, "gone", "old"), shown(site, "cut", "old")]).toEqual([1, 2]);
      yield* TestClock.adjust("10 minutes");
      expect(yield* h.sites.thumbnail(key("cut"))).toEqual(served(p));
      expect(yield* h.sites.thumbnail(key("gone"))).toMatchObject(failed);
      expect(shown(site, "gone", "old")).toBe(1);
      // The core started again asks once more.
      yield* h.restart;
      expect(yield* h.sites.thumbnail(key("gone"))).toMatchObject(failed);
      expect(yield* h.sites.thumbnail(key("gone"))).toMatchObject(failed);
      expect(shown(site, "gone", "old")).toBe(2);
    }).pipe(Effect.scoped),
);

it.effect(
  "a picture its site didn't have is asked for again on another route, and once its item is looked up again",
  () =>
    Effect.gen(function* () {
      const p = picture("p", 480);
      // The same item at a site without the picture and at one with it.
      const without = yield* fixtureSiteOf([pictured("one", [])]);
      const with_ = yield* fixtureSiteOf([pictured("one", [p])]);
      const h = yield* setupWith(undefined, [fixture]);
      const one = { site: "fixture", id: "one" };
      const link = `${fixtureSite.link("one")}/thumbnail/p`;
      yield* h.sites.noteOldThumbnails([{ item: one, url: link, at: 0 }]);
      h.set.route = viaProxy(without);
      expect(yield* h.sites.thumbnail(one)).toMatchObject({ _tag: "failed" });
      h.set.route = viaProxy(with_);
      expect(yield* h.sites.thumbnail(one)).toEqual(served(p));

      // On one route, the site has it by the time the item is looked up.
      const pictures: (typeof p)[] = [];
      const site = yield* fixtureSiteOf([pictured("two", pictures)]);
      h.set.route = viaProxy(site);
      const two = { site: "fixture", id: "two" };
      yield* h.sites.noteOldThumbnails([
        { item: two, url: `${fixtureSite.link("two")}/thumbnail/p`, at: 0 },
      ]);
      expect(yield* h.sites.thumbnail(two)).toMatchObject({ _tag: "failed" });
      pictures.push(p);
      expect(yield* h.sites.thumbnail(two)).toMatchObject({ _tag: "failed" });
      expect(shown(site, "two", "p")).toBe(1);
      yield* h.probe("a", fixtureSite.link("two"));
      yield* h.end;
      expect(yield* h.sites.thumbnail(two)).toEqual(served(p));
    }).pipe(Effect.scoped),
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
        inUse: () => Effect.void,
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

// ---- Site pages: a read through the site's reader, on the route, under the
// site's pacing and cooldown, never an add (docs/adr/0016-a-site-page-is-a-read.md).

const pageVideo = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
const pageRead = (rows: ReadonlyArray<string> = [pageVideo]): PageRead => ({
  header: {
    kind: "channel",
    title: "T",
    link: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa",
    tab: "videos",
    tabs: ["videos"],
  },
  rows: rows.map((link) => ({ kind: "video" as const, link, title: link })),
  unread: 0,
  unknown: [],
});
// A YouTube reader whose reads `answer` gives, counting them; its comments
// and suggestions, `more`'s, noting the token and words each was asked for.
const pagesBy = (
  answer: (n: number) => Effect.Effect<PageRead, PageFailure>,
  more: {
    readonly comments?: (token: string | undefined) => Effect.Effect<CommentsRead, PageFailure>;
    readonly suggestions?: (words: string) => Effect.Effect<ReadonlyArray<string>, PageFailure>;
  } = {},
) => {
  const log = {
    reads: 0,
    languages: [] as Array<string | undefined>,
    comments: [] as Array<string | undefined>,
    suggestions: [] as Array<string>,
  };
  const reader: Reader = {
    site: "youtube",
    version: "test",
    recognize: recognizeYoutube,
    read: (_canonical, _token, _http, language) =>
      Effect.suspend(() => {
        log.languages.push(language);
        return answer(++log.reads);
      }),
    comments: (_canonical, _sort, token) =>
      Effect.suspend(() => {
        log.comments.push(token);
        return more.comments?.(token) ?? Effect.die("no comments here");
      }),
    suggestionsFrom: "https://suggest.example/",
    suggestions: (words) =>
      Effect.suspend(() => {
        log.suggestions.push(words);
        return more.suggestions?.(words) ?? Effect.die("no suggestions here");
      }),
  };
  return { log, reader };
};
const inPages = (reader: Reader) =>
  setupWith(undefined, undefined, undefined, undefined, undefined, [reader]);

it.effect("an address with no page is no page, with why, and nothing is asked of any site", () =>
  Effect.gen(function* () {
    const { reader, log } = pagesBy(() => Effect.succeed(pageRead()));
    const { sites } = yield* inPages(reader);
    expect(yield* sites.page("https://www.youtube.com/feed/history", "en")).toEqual({
      _tag: "none",
      reason: "no_page",
    });
    expect(yield* sites.page("https://music.youtube.com/watch?v=aaaaaaaaaaa", "en")).toEqual({
      _tag: "none",
      reason: "music",
    });
    expect(yield* sites.page("https://example.org/x", "en")).toEqual({
      _tag: "none",
      reason: "no_page",
    });
    expect(log.reads).toBe(0);
  }),
);

it.effect(
  "the language of titles reaches a list's downloader, never a single video's, and a page's reader, and a page kept in the last one isn't shown in the next",
  () =>
    Effect.gen(function* () {
      const { reader, log } = pagesBy(() => Effect.succeed(pageRead()));
      const { sites, probe, call, finish } = yield* inPages(reader);
      yield* sites.page(pageVideo, "en");
      yield* TestClock.adjust("1 second");
      yield* sites.page(pageVideo, "uk");
      yield* sites.page(pageVideo, "uk");
      expect(log.languages).toEqual(["en", "uk"]);
      const link = "https://www.youtube.com/playlist?list=PLaaaaaaaaaaaaaaaa";
      const askedIn = (task: string, at: string, walk?: SitesWalk) =>
        Effect.gen(function* () {
          // Past the site's spacing between look-ups.
          yield* TestClock.adjust("1 minute");
          expect(yield* probe(task, at, walk === undefined ? {} : { walk })).toEqual({
            _tag: "started",
          });
          const c = yield* call;
          yield* finish(c, { ok: probed(c.link) });
          return c.run.titleLanguage;
        });
      expect(yield* askedIn("list", link, { ...walkOf([]).walk, language: "uk" })).toBe("uk");
      expect(yield* askedIn("video", pageVideo)).toBeUndefined();
    }),
);

const aComment = {
  id: "c1",
  link: `${pageVideo}&lc=c1`,
  author: { name: "@someone" },
  text: "Hi",
  pinned: false,
  hearted: false,
};

it.effect(
  "a video's comments are read when asked and kept for Back, with the site's count of them where it gives one, the token for more this core's own, and a video whose comments are off, or an address that is no video's, says so",
  () =>
    Effect.gen(function* () {
      const { reader, log } = pagesBy(() => Effect.succeed(pageRead()), {
        comments: (token) =>
          Effect.succeed(
            token === undefined
              ? { comments: [aComment], next: "SITE-TOKEN", count: 41, unread: 0, unknown: [] }
              : { comments: [{ ...aComment, id: "c2" }], unread: 0, unknown: [] },
          ),
      });
      const { sites } = yield* inPages(reader);
      const first = yield* sites.comments(pageVideo, "top");
      expect(first).toMatchObject({ _tag: "comments", comments: [aComment], count: 41 });
      const next = first._tag === "comments" ? first.next : undefined;
      expect(next).toEqual(expect.any(String));
      expect(next).not.toBe("SITE-TOKEN");
      expect(yield* sites.comments(pageVideo, "top")).toEqual(first);
      // Past the site's spacing between reads.
      yield* TestClock.adjust("1 second");
      const more = yield* sites.comments(pageVideo, "top", next);
      expect(more).toMatchObject({ _tag: "comments", comments: [{ id: "c2" }] });
      expect(more).not.toHaveProperty("count");
      expect(log.comments).toEqual([undefined, "SITE-TOKEN"]);
      // A token is its order's alone, and no page's.
      expect(yield* sites.comments(pageVideo, "newest", next)).toEqual({ _tag: "bad_token" });
      expect(yield* sites.page(pageVideo, "en", next)).toEqual({ _tag: "bad_token" });
      expect(yield* sites.comments("https://www.youtube.com/@some/videos", "top")).toEqual({
        _tag: "none",
      });
      const off = pagesBy(() => Effect.succeed(pageRead()), {
        comments: () => Effect.succeed({ comments: [], off: true, unread: 0, unknown: [] }),
      });
      const { sites: quiet } = yield* inPages(off.reader);
      expect(yield* quiet.comments(pageVideo, "top")).toMatchObject({
        _tag: "problem",
        problem: { _tag: "comments_off" },
      });
    }),
);

// Bug: a page's rows and a video's comments ignored a find's `page.limit`.
it.effect(
  "a page's rows and a video's comments give at most the limit asked of a read, then a token for the rest of that read that asks the site nothing, is no other page's or order's, is the same each time that place is cut, and holds its read past its keeping for Back and a newer read of the page; the read's end gives the token for the site's next read",
  () =>
    Effect.gen(function* () {
      const links = ["a", "b", "c"].map((x) => `https://www.youtube.com/watch?v=${x.repeat(11)}`);
      const newer = "https://www.youtube.com/watch?v=ddddddddddd";
      // The site's first read holds three rows and more after them; its next read, another row.
      const { reader, log } = pagesBy(
        (n) => Effect.succeed(n === 1 ? { ...pageRead(links), next: "SITE" } : pageRead([newer])),
        {
          comments: (token) =>
            Effect.succeed(
              token === undefined
                ? {
                    comments: ["c1", "c2", "c3"].map((id) => ({ ...aComment, id })),
                    next: "SITE-TOKEN",
                    count: 41,
                    unread: 0,
                    unknown: [],
                  }
                : { comments: [], unread: 0, unknown: [] },
            ),
        },
      );
      const { sites } = yield* inPages(reader);
      const channel = "https://www.youtube.com/@some/videos";
      const rowsOf = (a: PageAnswer) => (a._tag === "page" ? a.rows.map((r) => r.link) : a._tag);
      const nextOf = (a: PageAnswer) => (a._tag === "page" ? a.next : undefined);
      const first = yield* sites.page(channel, "en", undefined, undefined, 2);
      expect(rowsOf(first)).toEqual(links.slice(0, 2));
      const cut = nextOf(first);
      expect(cut).toEqual(expect.any(String));
      // Back to the first part: the kept read, the same token for its rest.
      const back = yield* sites.page(channel, "en", undefined, undefined, 2);
      expect(rowsOf(back)).toEqual(links.slice(0, 2));
      expect(nextOf(back)).toBe(cut);
      expect(rowsOf(yield* sites.page(channel, "en", cut, undefined, 2))).toEqual(links.slice(2));
      expect(log.reads).toBe(1);
      // A cut's token is its page's alone.
      expect(
        yield* sites.page("https://www.youtube.com/@other/videos", "en", cut, undefined, 2),
      ).toEqual({ _tag: "bad_token" });
      // Past the site's spacing between reads.
      yield* TestClock.adjust("1 second");
      const comments = yield* sites.comments(pageVideo, "top", undefined, 2);
      expect(comments).toMatchObject({
        _tag: "comments",
        count: 41,
        comments: [{ id: "c1" }, { id: "c2" }],
      });
      const more = comments._tag === "comments" ? comments.next : undefined;
      expect(yield* sites.comments(pageVideo, "newest", more, 2)).toEqual({ _tag: "bad_token" });
      // Past the read's keeping for Back, and once a newer read of the page
      // replaced it, a cut's token still gives the rest of its own read.
      yield* TestClock.adjust("6 minutes");
      expect(rowsOf(yield* sites.page(channel, "en", undefined, undefined, 2))).toEqual([newer]);
      expect(log.reads).toBe(2);
      const rest = yield* sites.page(channel, "en", cut, undefined, 2);
      expect(rowsOf(rest)).toEqual(links.slice(2));
      const last = yield* sites.comments(pageVideo, "top", more, 2);
      expect(last).toMatchObject({ _tag: "comments", comments: [{ id: "c3" }] });
      expect(last).not.toHaveProperty("count");
      expect(log.comments).toEqual([undefined]);
      // The read's end gives the token for the site's next read.
      const next = nextOf(rest);
      expect(next).toEqual(expect.any(String));
      expect(next).not.toBe(cut);
      yield* TestClock.adjust("1 second");
      expect(rowsOf(yield* sites.page(channel, "en", next, undefined, 2))).toEqual([newer]);
      expect(log.reads).toBe(3);
    }),
);

it.effect(
  "a page and its comments are read on the route to the page, and suggestions on the route to the address that gives them, while the proxy of every other address is down",
  () =>
    Effect.gen(function* () {
      const { reader } = pagesBy(() => Effect.succeed(pageRead()), {
        comments: () => Effect.succeed({ comments: [aComment], unread: 0, unknown: [] }),
        suggestions: () => Effect.succeed(["a one"]),
      });
      const { sites, set } = yield* inPages(reader);
      // An address no request can go out on, which is down from the first.
      set.route = { _tag: "proxy", url: "", computer: true };
      const asks = {
        page: () => sites.page("https://www.youtube.com/@some/videos", "en"),
        comments: () => sites.comments(pageVideo, "top"),
        suggestions: () => sites.suggestions("youtube", "a"),
      };
      for (const ask of Object.values(asks))
        expect(yield* ask()).toMatchObject({
          _tag: "problem",
          problem: { _tag: "held", hold: { code: "system_proxy_down" } },
        });
      const own = ["https://www.youtube.com/@some/videos", pageVideo, reader.suggestionsFrom];
      set.routeOf = (link) => (own.includes(link) ? { _tag: "direct" } : undefined);
      for (const [answer, ask] of Object.entries(asks)) {
        expect(yield* ask()).toMatchObject({ _tag: answer });
        // Past the site's spacing between reads.
        yield* TestClock.adjust("1 second");
      }
    }),
);

it.effect(
  "HTTP 429 on a comments or suggestions read puts the site in the cooldown its pages wait on",
  () =>
    Effect.gen(function* () {
      for (const ask of ["comments", "suggestions"] as const) {
        const refused = Effect.fail({ _tag: "refused", status: 429, after: 90 } as const);
        const { reader, log } = pagesBy(() => Effect.succeed(pageRead()), {
          comments: () => refused,
          suggestions: () => refused,
        });
        const { sites } = yield* inPages(reader);
        const answer =
          ask === "comments"
            ? yield* sites.comments(pageVideo, "top")
            : yield* sites.suggestions("youtube", "x");
        const held = { _tag: "held", hold: { code: "cooldown", params: { site: "youtube" } } };
        expect(answer).toMatchObject({ _tag: "problem", problem: held });
        expect(yield* sites.page("https://www.youtube.com/@some/videos", "en")).toMatchObject({
          problem: held,
        });
        expect(log.reads).toBe(0);
      }
    }),
);

it.effect(
  "a page opened as its site's wait is over tries it for the downloads there, and waits while one of them does",
  () =>
    Effect.gen(function* () {
      const go = yield* Deferred.make<void>();
      const { reader, log } = pagesBy(() => Effect.as(Deferred.await(go), pageRead()));
      const h = yield* inPages(reader);
      const video = (n: number) => `https://www.youtube.com/watch?v=aBcDeFgHiJ${n}`;
      const page = h.sites.page("https://www.youtube.com/@some/videos", "en");
      const follows = { hold: { code: "after_trial" } };
      const slow = { error: failing({ _tag: "cooldown", on: "site" }) };
      yield* h.probe("a", video(1));
      yield* h.finish(yield* h.call, slow);
      yield* TestClock.adjust("15 minutes");
      expect(yield* h.probe("b", video(2))).toEqual({ _tag: "started" });
      expect(yield* page).toMatchObject({ problem: { _tag: "held", ...follows } });
      expect(log.reads).toBe(0);
      yield* h.finish(yield* h.call, slow);
      yield* TestClock.adjust("30 minutes");
      const reads = yield* Effect.forkChild(page, { startImmediately: true });
      yield* TestClock.adjust("1 second");
      expect(yield* h.probe("c", video(3))).toMatchObject(follows);
      yield* Deferred.succeed(go, undefined);
      expect(yield* Fiber.join(reads)).toMatchObject({ _tag: "page" });
      expect(yield* h.probe("c", video(3))).toEqual({ _tag: "started" });
    }),
);

it.effect(
  "a newer suggestions ask replaces one still waiting for its turn, which sends nothing, and the site's suggestions are kept per words",
  () =>
    Effect.gen(function* () {
      const answered = yield* Deferred.make<void>();
      const { reader, log } = pagesBy(() => Effect.succeed(pageRead()), {
        suggestions: (words) =>
          Effect.as(words === "a" ? Deferred.await(answered) : Effect.void, [`${words} one`]),
      });
      const { sites } = yield* inPages(reader);
      const ask = (words: string) =>
        Effect.forkChild(sites.suggestions("youtube", words), { startImmediately: true });
      const a = yield* ask("a");
      const ab = yield* ask("ab");
      const abc = yield* ask("abc");
      yield* Deferred.succeed(answered, undefined);
      yield* TestClock.adjust("2 seconds");
      expect(yield* Fiber.join(a)).toEqual({ _tag: "suggestions", suggestions: ["a one"] });
      expect(yield* Fiber.join(ab)).toEqual({ _tag: "replaced" });
      expect(yield* Fiber.join(abc)).toEqual({ _tag: "suggestions", suggestions: ["abc one"] });
      expect(log.suggestions).toEqual(["a", "abc"]);
      expect(yield* sites.suggestions("youtube", " abc ")).toEqual({
        _tag: "suggestions",
        suggestions: ["abc one"],
      });
      expect(log.suggestions).toHaveLength(2);
    }),
);

it.effect("a read the site never answers is an empty answer, tried once more", () =>
  Effect.gen(function* () {
    const { reader, log } = pagesBy(() => Effect.never);
    const h = yield* inPages(reader);
    const fiber = yield* Effect.forkChild(
      h.sites.page("https://www.youtube.com/results?search_query=x", "en"),
    );
    yield* Effect.yieldNow;
    yield* TestClock.adjust("31 seconds");
    yield* TestClock.adjust("3 seconds");
    yield* TestClock.adjust("31 seconds");
    expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "problem", problem: { _tag: "empty" } });
    expect(log.reads).toBe(2);
  }),
);

it.effect(
  "a page the site says is gone is gone, private where the site's rule says a private page reads so",
  () =>
    Effect.gen(function* () {
      const { reader } = pagesBy(() =>
        Effect.fail({ _tag: "gone", text: "The playlist does not exist." }),
      );
      const { sites } = yield* inPages(reader);
      expect(yield* sites.page("https://www.youtube.com/playlist?list=PLabc", "en")).toMatchObject({
        _tag: "problem",
        problem: { _tag: "gone", text: "The playlist does not exist.", private: true },
      });
    }),
);

it.effect(
  "a page the site changed is unreadable with the reader's version, and a read that failed on the route says so",
  () =>
    Effect.gen(function* () {
      const { reader } = pagesBy(() =>
        Effect.fail({ _tag: "unreadable", version: "18.3.0", why: "TypeError" }),
      );
      const { sites } = yield* inPages(reader);
      expect(yield* sites.page(pageVideo, "en")).toMatchObject({
        problem: { _tag: "unreadable", version: "18.3.0" },
      });
    }),
);

it.effect("a route that failed under a read is no change of the page", () =>
  Effect.gen(function* () {
    const { reader } = pagesBy(() => Effect.fail({ _tag: "network", cause: {} as never }));
    const { sites } = yield* inPages(reader);
    expect(yield* sites.page(pageVideo, "en")).toMatchObject({
      _tag: "problem",
      problem: { _tag: "route" },
    });
  }),
);

it.effect(
  "a dev or test core reads the fixture site's pages by default, each row keyed as the site's item, and its channel as a followable list",
  () =>
    Effect.gen(function* () {
      const { sites } = yield* setupWith();
      const answer = yield* sites.page("http://fixture.test/channel/abc", "en");
      expect(answer).toMatchObject({
        _tag: "page",
        kind: "channel",
        item: { site: "fixture", id: "/channel/abc" },
      });
      expect(answer._tag === "page" && answer.rows[0]!.item).toEqual({
        site: "fixture",
        id: "abc-0",
      });
    }),
);

// A playback that backs off says nothing of the task's own download.
it.effect("a playback's retries are its own, and go when it is stopped", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.otherSites({ pause: 1000 });
    const y = "https://youtu.be/aaaaaaaaaaa";
    yield* h.probe("y", y);
    const ok = yield* h.finish(yield* h.call, { ok: probed(y) });
    const data = (ok.e as { value: Probed }).value.fetchData;
    yield* TestClock.adjust("10 seconds");
    yield* h.play("p", "youtube", data);
    yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff" }) });
    const rows = () =>
      Effect.map(
        h.sql<{ readonly step: string }>`SELECT step FROM sites_retries WHERE task = 'p'`,
        (rs) => rs.map((r) => r.step),
      );
    expect(yield* rows()).toEqual(["fetch:play"]);
    yield* h.sites.stop({ task: "p", epoch: 1, kind: "fetch", on: "play1", playing: true });
    expect(yield* rows()).toEqual([]);
  }),
);

// The queue doesn't offer a playback again, so one held would only fail.
it.effect(
  "a playback on a host that had gone quiet plays at the first press once the host answers again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.otherSites({ pause: 1000 });
      const y = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      yield* h.probe("y", y);
      const ok = yield* h.finish(yield* h.call, { ok: probed(y) });
      const data = (ok.e as { value: Probed }).value.fetchData;
      const z = "https://www.youtube.com/watch?v=bbbbbbbbbbb";
      for (let i = 0; i < 2; i++) {
        yield* TestClock.adjust("10 seconds");
        yield* h.probe("z", z);
        yield* h.finish(yield* h.call, { error: failing({ _tag: "backoff", noAnswer: true }) });
      }
      yield* TestClock.adjust("10 seconds");
      const check = (h.set.hostCheck = yield* h.paused);
      const pressed = yield* Effect.forkChild(h.play("p", "youtube", data));
      yield* Deferred.await(check.entered);
      yield* Deferred.succeed(check.go, undefined);
      expect(yield* Fiber.join(pressed)).toEqual({ _tag: "started" });
    }),
);

// Often the fix is out and only this app hasn't looked.
it.effect(
  "a page no downloader could read asks for a look for newer tools as it starts to wait and on Try now, never each time it is offered",
  () =>
    Effect.gen(function* () {
      const h = yield* toolSetup;
      yield* h.tries("a", h.unread);
      expect(h.looks.n).toBe(1);
      yield* h.offered("a");
      expect(h.looks.n).toBe(1);
      expect(yield* h.offered("a", { tryAt: 9_000 * S })).toEqual({ _tag: "started" });
      expect(h.looks.n).toBe(2);
    }),
);

// Bug: over HTTP/2 all requests to a host share one connection, and after a
// VPN was switched each new one waited on the dead one too, for as long as the
// OS kept it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects in it.effect.each
it.effect.each([
  {
    name: "whose connection goes dead before it answers is answered over a new one",
    host: "dies unanswered",
    reads: ["whole"],
    connections: 2,
  },
  {
    name: "whose connection goes dead partway through the answer fails, and the next is answered over a new one",
    host: "dies partway",
    reads: ["failed", "whole"],
    connections: 2,
  },
  {
    name: "whose connection's own address has left the computer is answered over a new one",
    host: "is another network's",
    reads: ["whole"],
    connections: 2,
  },
  {
    name: "that thinks for longer than a dead connection is kept is waited for",
    host: "is slow",
    reads: ["whole"],
    connections: 1,
  },
  {
    name: "that thinks as long after saying it takes no more requests is waited for",
    host: "is slow and closing",
    reads: ["whole"],
    connections: 1,
  },
])("a request to a site $name", ({ host, reads, connections }) =>
  Effect.gen(function* () {
    const trusted = tls.getCACertificates("default");
    yield* Effect.acquireRelease(
      Effect.sync(() => tls.setDefaultCACertificates([...trusted, selfSigned.cert])),
      () => Effect.sync(() => tls.setDefaultCACertificates(trusted)),
    );
    const opened = new Set<net.Socket>();
    const portOf = (s: net.Server) =>
      Effect.acquireRelease(
        Effect.callback<number>((resume) => {
          s.listen(0, "127.0.0.1", () =>
            resume(Effect.succeed((s.address() as net.AddressInfo).port)),
          );
        }),
        () =>
          Effect.sync(() => {
            for (const c of opened) c.destroy();
            s.close();
          }),
      );
    // The line to the site: `goDead` stops its bytes, and it stays open.
    let made = 0;
    let goDead = () => {};
    // Ten pings take longer than a connection may bring nothing.
    let addresses = new Set(["127.0.0.1"]);
    const looks: Looks = { every: 20, ping: 50, silent: 300, addresses: () => addresses };
    const site = http2.createSecureServer(selfSigned, (req, res) => {
      if (made > 1) return void res.end("whole");
      if (host === "dies unanswered") goDead();
      else if (host === "dies partway") res.write("part");
      else if (host === "is another network's") addresses = new Set();
      else if (host === "is slow and closing") {
        // Such a session is pinged no more, so only time tells it is slow.
        setTimeout(() => res.end("whole"), 2 * looks.silent);
        req.stream.session!.close();
      } else {
        let pings = 0;
        req.stream.session!.on("ping", () => void (++pings === 10 && res.end("whole")));
      }
    });
    const sitePort = yield* portOf(site);
    const line = yield* portOf(
      net.createServer((near) => {
        made++;
        const far = net.connect(sitePort, "127.0.0.1");
        for (const s of [near, far]) opened.add(s.on("error", () => {}));
        near.pipe(far).pipe(near);
        goDead = () => void [near, far].map((s) => s.unpipe().resume());
      }),
    );
    const h = yield* setupWith(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      looks,
    );
    yield* h.probe("a", "https://example.org/a");
    const { run } = yield* h.call;
    const read = Effect.gen(function* () {
      let text = "";
      const res = yield* run.http.get(`https://127.0.0.1:${line}/`);
      yield* Stream.runForEach(res.stream, (chunk) =>
        Effect.sync(() => {
          text += Buffer.from(chunk).toString();
          if (text === "part") goDead();
        }),
      );
      return text;
    });
    const got: Array<string> = [];
    for (const _ of reads) got.push(yield* Effect.orElseSucceed(read, () => "failed"));
    expect({ got, made }).toEqual({ got: reads, made: connections });
  }),
);

// Bug: it waited for a sign-in at the page's site, which never helped, and
// signing in to the video's own site freed nothing.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each<readonly [string, DownloaderError, string]>([
  ["asks for an older account", failing({ _tag: "wall", reason: "age" }), "sign_in"],
  [
    "takes for a bot",
    failing({ _tag: "downloader", why: "turned_away", bot: true }),
    "turned_away",
  ],
  ["says is private", { _tag: "gone", private: true }, "sign_in"],
])(
  "a page's video that its own site %s waits for a sign-in there, not at the page's, and goes on with it, no request carrying one site's account to the other",
  ([, refusal, waits]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const page = "https://example.org/post";
      const media = "https://www.youtube.com/watch?v=aBcDeFgHiJk";
      const signIn = (site: string, name: string, value: string) =>
        h.push(site, [{ name, value, domain: `.${rules.hostsOf(site)[0]!}`, path: "/" }]);
      const asked = (c: Call) => [
        c.link,
        c.run.cookies === undefined
          ? undefined
          : fs
              .readFileSync(c.run.cookies.file, "utf8")
              .match(/page's|video's/g)
              ?.join(),
      ];
      yield* signIn("example.org", "sid", "page's");
      yield* h.signIns.write("example.org", { use: "always" }, undefined, false, () => ({}), true);
      const q = yield* queueOf(h, { a: page });
      yield* q.add("a");
      const first = yield* h.call;
      expect(asked(first)).toEqual([page, "page's"]);
      yield* Deferred.fail(first.end, { ...refusal, stoppedAt: media } as DownloaderError);
      const own = yield* h.call;
      expect(asked(own)).toEqual([media, undefined]);
      expect(yield* h.finish(own, { error: refusal })).toMatchObject({
        e: { hold: { code: waits, params: { site: "youtube" } } },
      });
      // Its owner puts it back in line.
      yield* q.add("a");
      yield* TestClock.adjust("10 minutes");
      yield* q.settle;
      expect(yield* Queue.size(h.calls)).toBe(0);
      yield* signIn("youtube", "SID", "video's");
      yield* h.sites.signInChanged("youtube", false);
      yield* q.settle;
      const signedIn = yield* h.call;
      expect(asked(signedIn)).toEqual([media, "video's"]);
      const { e } = yield* h.finish(signedIn, { ok: probed(media) });
      const got = (e as { value: Probed }).value;
      expect(got.item.site).toBe("youtube");
      // A list's entry keeps its page for its item.
      yield* TestClock.adjust("10 minutes");
      expect(yield* h.fetch("a", "example.org", got.fetchData)).toEqual({ _tag: "started" });
      expect(asked(yield* h.call)[1]).toBe("video's");
    }),
);

// Bug: the page's site was held, which asked for nothing, and the video's own
// downloads went on asking a site that had said to stop.
it.effect(
  "a page whose video's site asks to slow down holds that site's downloads and the rest of the page's list, not another page of its site, and is looked up again once the time is over, or once for each Try now",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const video = "https://www.youtube.com/watch?v=aBcDeFgHiJk";
      const link = (task: string) => `https://example.org/${task}`;
      const slow = (host: string) => ({
        error: failing({ _tag: "cooldown", on: "site", after: 600_000, host }),
      });
      const waits = { _tag: "hold", hold: { code: "cooldown", params: { site: "youtube" } } };
      const entry = (task: string, x = {}) => h.probe(task, link(task), { fromList: "walk", ...x });
      expect(yield* entry("a")).toEqual({ _tag: "started" });
      expect((yield* h.finish(yield* h.call, slow("www.youtube.com"))).e).toMatchObject(waits);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("v", video)).toMatchObject(waits);
      expect(yield* entry("b")).toMatchObject(waits);
      expect(yield* h.probe("c", link("c"))).toEqual({ _tag: "started" });
      // Its own video there too, it waits alone, however often it is offered.
      expect((yield* h.finish(yield* h.call, slow("www.youtube.com"))).e).toMatchObject(waits);
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", link("c"))).toMatchObject(waits);
      const tryAt = yield* h.stamp;
      yield* TestClock.adjust("1 second");
      expect(yield* entry("a", { tryAt })).toEqual({ _tag: "started" });
      yield* h.finish(yield* h.call, slow("www.youtube.com"));
      yield* TestClock.adjust("1 minute");
      for (const task of ["a", "b"]) expect(yield* entry(task, { tryAt })).toMatchObject(waits);
      yield* TestClock.adjust("11 minutes");
      // One tries the video's site, for its own downloads too.
      expect(yield* entry("a")).toEqual({ _tag: "started" });
      const tries = yield* h.call;
      yield* TestClock.adjust("1 minute");
      const follows = { hold: { code: "after_trial", params: { site: "youtube" } } };
      expect(yield* entry("b")).toMatchObject(follows);
      expect(yield* h.probe("v", video)).toMatchObject(follows);
      // With no video there after all, it says nothing of that site.
      yield* h.finish(tries, { ok: probed(link("a")) });
      expect(yield* entry("b")).toEqual({ _tag: "started" });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("v", video)).toMatchObject(follows);
      yield* h.finish(yield* h.call, { ok: probed(video) });
      expect(yield* h.probe("v2", video.replace("Jk", "Jm"))).toEqual({ _tag: "started" });
      yield* h.call;
      yield* TestClock.adjust("1 minute");
      // A site of the same company as its video's, which no rule names.
      expect(yield* h.probe("n", "https://newsroom.tiktok.com/n")).toEqual({ _tag: "started" });
      expect((yield* h.finish(yield* h.call, slow("www.tiktok.com"))).e).toMatchObject({
        hold: { params: { site: "tiktok" } },
      });
    }),
);

it.effect(
  "a host of the page's own domain that refuses this network is the page's own site, whose sign-in is tried",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const page = "https://example.org/post";
      yield* h.push("example.org", [
        { name: "sid", value: "v", domain: ".example.org", path: "/" },
      ]);
      expect(yield* h.probe("a", page)).toEqual({ _tag: "started" });
      const { e } = yield* h.finish(yield* h.call, {
        error: failing({
          _tag: "cooldown",
          on: "site",
          blocked: true,
          host: "video.example.org",
        }),
      });
      expect(e).toMatchObject({ _tag: "hold", hold: { code: "pacing" } });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("a", page)).toEqual({ _tag: "started" });
      expect((yield* h.call).run.cookies).toBeDefined();
    }),
);

// Bug: such a fetch sent the video's site an account only the page had asked
// for, or waited for one.
it.effect(
  "a video another site's page or list gave, looked up signed in there, is fetched with no account at its own site, and with one only once that site refuses or where it is chosen; a page's own media host takes the page's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const media = "https://www.youtube.com/watch?v=aBcDeFgHiJk";
      const refused = { error: failing({ _tag: "wall", reason: "members" }) } as const;
      const signIn = (site: string, name: string, value: string) =>
        h.push(site, [{ name, value, domain: `.${rules.hostsOf(site)[0]!}`, path: "/" }]);
      const accountOf = (c: Call) =>
        c.run.cookies === undefined
          ? undefined
          : /page's|video's/.exec(fs.readFileSync(c.run.cookies.file, "utf8"))?.[0];
      yield* signIn("example.org", "sid", "page's");
      // The page of `task`, which asks for its sign-in, and what it leads to.
      const lookedUp = (task: string, to: string) =>
        Effect.gen(function* () {
          const page = `https://example.org/${task}`;
          yield* TestClock.adjust("10 minutes");
          yield* h.probe(task, page);
          yield* h.finish(yield* h.call, refused);
          yield* TestClock.adjust("10 minutes");
          yield* h.probe(task, page);
          const signedIn = yield* h.call;
          expect(accountOf(signedIn)).toBe("page's");
          const { e } = yield* h.finish(signedIn, { ok: probed(to) });
          yield* TestClock.adjust("10 minutes");
          return (e as { value: Probed }).value;
        });
      // The account its fetch carries, and how the fetch ends.
      const fetched = (task: string, p: Probed, outcome: Parameters<typeof h.finish>[1]) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("10 minutes");
          expect(yield* h.fetch(task, p.item.site, p.fetchData)).toEqual({ _tag: "started" });
          const c = yield* h.call;
          const as = accountOf(c);
          const ends = (yield* h.finish(c, outcome)).e._tag;
          // What the library says of the file is who it was fetched as.
          if (ends === "done")
            expect(
              yield* h.sites.madeBy(h.step(task, "deliver"), p.item.site, p.fetchData),
            ).toEqual({
              engine: "fake",
              identity: as === undefined ? "anonymous" : "signed_in",
            });
          return [as, ends];
        });
      const done = { ok: [] };
      const a = yield* lookedUp("a", media);
      expect(a.item.site).toBe("youtube");
      // Refused, it waits for that site's sign-in, then takes it.
      expect(yield* fetched("a", a, refused)).toEqual([undefined, "reprobe"]);
      yield* TestClock.adjust("10 minutes");
      expect(yield* h.fetch("a", "youtube", a.fetchData)).toMatchObject({
        _tag: "hold",
        hold: { code: "sign_in", params: { site: "youtube" } },
      });
      yield* signIn("youtube", "SID", "video's");
      expect(yield* fetched("a", a, done)).toEqual(["video's", "done"]);
      const b = yield* lookedUp("b", media);
      expect(yield* fetched("b", b, done)).toEqual([undefined, "done"]);
      const own = yield* lookedUp("c", "https://media.example.org/c.mp4");
      expect(yield* fetched("c", own, done)).toEqual(["page's", "done"]);
      const chosen = yield* lookedUp("d", media);
      // A list signed in to gives its video whole.
      yield* h.signIns.write("example.org", { use: "always" }, undefined, false, () => ({}), true);
      const list = "https://example.org/e";
      const w = walkOf(["enough"]);
      yield* TestClock.adjust("10 minutes");
      yield* h.probe("e", list, { walk: w.walk });
      const listing = yield* h.call;
      expect(accountOf(listing)).toBe("page's");
      const report = listing.report as ProbeReport;
      yield* report.list({ link: list, kind: "playlist", newestFirst: false });
      const given = { probed: { offer: offerOf(media), data: {} } };
      yield* report.entries([{ link: media, isList: false, position: 1, ...given }], {});
      yield* h.sites.stop(h.step("e", "probe"));
      expect(yield* fetched("e", w.batches[0]!.rows[0]!.probed!, done)).toEqual([
        undefined,
        "done",
      ]);
      yield* h.signIns.write("youtube", { use: "always" }, undefined, false, () => ({}), true);
      expect(yield* fetched("d", chosen, done)).toEqual(["video's", "done"]);
      // Whatever the site's use has become by the delivery.
      yield* h.signIns.write("youtube", { use: "needed" }, undefined, false, () => ({}), true);
      expect(
        yield* h.sites.madeBy(h.step("d", "deliver"), "youtube", chosen.fetchData),
      ).toMatchObject({ identity: "signed_in" });
    }),
);

// ---- A person's own link to one file, once bytes of it are here.

// The file a link leads to, for a downloader that answers a look-up from
// `says` and never fetches.
const fileAt = (link: string): Probe => {
  const p = probed(link);
  const file = { name: "os.iso", ending: "iso", sort: "disk_image" } as const;
  return p._tag === "probed"
    ? { ...p, probed: { ...p.probed, offer: { ...p.probed.offer, file } } }
    : p;
};
const refusedAs = (why: Extract<DownloaderClass, { _tag: "downloader" }>["why"]) =>
  failing({ _tag: "downloader", why } as DownloaderClass);
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a removed file", { _tag: "gone" }, "stopped"],
  [
    "a bare 403, which reads as a refused network",
    failing({ _tag: "cooldown", on: "site", blocked: true }),
    "stopped",
  ],
  ["the site asking to slow down", failing({ _tag: "cooldown", on: "site" }), "cooldown"],
  [
    "the site's own word that it wants a sign-in",
    failing({ _tag: "wall", reason: "sign_in" }),
    "sign_in",
  ],
  ["no answer", failing({ _tag: "backoff", noAnswer: true }), "backoff"],
  ["the site's own error", failing({ _tag: "backoff" }), "backoff"],
  ["a tool that broke", refusedAs("unreadable"), "failed"],
] satisfies ReadonlyArray<readonly [string, DownloaderError, string]>)(
  "a file's link looked up again for a download that holds part of it stops at a refusal, with no wait for a sign-in the site never asked for: %s",
  ([, error, ends]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const started = yield* h.sites.lookAgain(
        h.step("a", "probe"),
        {
          link: "https://example.org/os.iso?key=1",
          item: { site: "example.org", id: "os" },
          downloader: "fake",
          picks: [{ format: "f", parts: ["file:1"] }],
          folder: h.dir,
          newLink: false,
          readSignedIn: false,
        },
        h.onEnd("a") as never,
      );
      expect(started).toEqual({ _tag: "started" });
      const { e } = yield* h.finish(yield* h.call, { error });
      expect(e._tag === "hold" ? e.hold.code : e._tag).toBe(ends);
    }),
);

// Bug: its 403 read as the site letting a download through, so every download
// the site had asked to wait went out at once.
it.effect(
  "a file's link that no longer works, let out by Try now while its site holds every download, ends with the site's wait as it was",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const blocked = failing({ _tag: "cooldown", on: "site", blocked: true });
      yield* h.probe("a", "https://example.org/a");
      yield* h.finish(yield* h.call, { error: blocked });
      yield* TestClock.adjust("1 minute");
      yield* h.sites.lookAgain(
        h.step("b", "probe"),
        {
          link: "https://example.org/os.iso?key=1",
          item: { site: "example.org", id: "os" },
          downloader: "fake",
          picks: [{ format: "f", parts: ["file:1"] }],
          folder: h.dir,
          newLink: false,
          readSignedIn: false,
        },
        h.onEnd("b") as never,
        0,
        30 * S,
      );
      expect((yield* h.finish(yield* h.call, { error: blocked })).e).toEqual({ _tag: "stopped" });
      yield* TestClock.adjust("1 minute");
      expect(yield* h.probe("c", "https://example.org/c")).toMatchObject({
        _tag: "hold",
        hold: { code: "blocked", until: 900 * S },
      });
    }),
);

// Bug: a Retry, or a new link, of a file only an account may download said that
// its link stopped working, since each is asked signed out first.
it.effect(
  "a file's link refused signed out is asked again with the sign-in at hand, and only a refusal of that one is the link's end",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.push("example.org", [{ name: "sid", value: "v", domain: "example.org", path: "/" }]);
      const look = (task: string) =>
        h.sites.lookAgain(
          h.step(task, "probe"),
          {
            link: "https://example.org/os.iso",
            item: { site: "example.org", id: "os" },
            downloader: "fake",
            picks: [{ format: "f", parts: ["file:1"] }],
            folder: h.dir,
            newLink: false,
            readSignedIn: false,
          },
          h.onEnd(task) as never,
        );
      const error = failing({ _tag: "cooldown", on: "site", blocked: true });
      yield* look("works");
      const out = yield* h.call;
      expect(out.run.cookies).toBeUndefined();
      yield* Deferred.fail(out.end, error);
      yield* TestClock.adjust("1 minute");
      const signedIn = yield* h.call;
      expect(signedIn.run.cookies).toBeDefined();
      const { e } = yield* h.finish(signedIn, { ok: fileAt("https://example.org/os.iso") });
      expect(e._tag).toBe("done");
      yield* TestClock.adjust("10 minutes");
      yield* look("dead");
      yield* Deferred.fail((yield* h.call).end, error);
      yield* TestClock.adjust("1 minute");
      expect((yield* h.finish(yield* h.call, { error })).e).toEqual({ _tag: "stopped" });
    }),
);

// Bug: a start over that waited, or was paused, deleted what was kept and only
// then met a link that had expired, or a site that could go on again.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["whose link is dead by then keeps what it has", refusedAs("nothing"), "stopped", undefined],
  ["whose site doesn't answer keeps what it has", failing({ _tag: "backoff" }), "hold", undefined],
  ["whose site can go on by then does", "yes", "done", false],
  ["whose site still can't begins again", "cannot", "done", true],
] satisfies ReadonlyArray<
  readonly [string, DownloaderError | Continues, string, boolean | undefined]
>)("a file about to start over asks its link first: one %s", ([, says, ends, over]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const link = "https://example.org/os.iso";
    yield* h.probe("a", link);
    const found = yield* h.finish(yield* h.call, { ok: fileAt(link) });
    const data = (found.e as unknown as { value: Probed }).value.fetchData;
    yield* TestClock.adjust("10 minutes");
    let begun: boolean | undefined;
    yield* h.sites.fetch(
      h.step("a", "fetch"),
      "example.org",
      data,
      [],
      h.dir,
      h.onEnd("a") as never,
      0,
      undefined,
      {
        own: {
          kept: Effect.succeed(true),
          fresh: true,
          came: (x) => Effect.sync(() => void (begun = x)),
        },
      },
    );
    const asked = yield* h.call;
    expect(asked).toMatchObject({ call: "probe", link });
    if (typeof says !== "string") {
      expect((yield* h.finish(asked, { error: says })).e._tag).toBe(ends);
      return;
    }
    const p = fileAt(link) as Extract<Probe, { _tag: "probed" }>;
    yield* Deferred.succeed(asked.end, {
      ...p,
      probed: { ...p.probed, data: { continues: says } },
    });
    const fetch = yield* h.call;
    expect(fetch).toMatchObject({ call: "fetch" });
    expect(fetch.fresh === true).toBe(over);
    yield* fetch.report.progress({ unit: "bytes", done: 4, total: 10 });
    expect(begun).toBe(over);
    expect((yield* h.finish(fetch, { ok: [] })).e._tag).toBe(ends);
  }),
);

it.effect(
  "a fetch of a person's own file that is refused ends as a link that stopped working only once bytes of it are here, and may not go on from others, while a list's entry begins again by itself",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.probe("a", "https://example.org/os.iso");
      const found = yield* h.finish(yield* h.call, { ok: fileAt("https://example.org/os.iso") });
      const data = (found.e as unknown as { value: Probed }).value.fetchData;
      let came = 0;
      let told: ReadonlyArray<unknown> = [];
      yield* TestClock.adjust("10 minutes");
      const fetch = (task: string, kept: boolean) =>
        h.sites.fetch(
          h.step(task, "fetch"),
          "example.org",
          data,
          [],
          h.dir,
          h.onEnd(task) as never,
          0,
          undefined,
          {
            own: {
              kept: Effect.succeed(kept),
              fresh: false,
              came: (...said) =>
                Effect.sync(() => {
                  came++;
                  told = said;
                }),
            },
          },
        );
      const error = refusedAs("nothing");
      // Nothing of it came: the link never worked, which fails as any does.
      yield* fetch("never", false);
      expect((yield* h.finish(yield* h.call, { error })).e._tag).toBe("failed");
      yield* TestClock.adjust("10 minutes");
      yield* fetch("now", false);
      const c = yield* h.call;
      yield* c.report.progress({ unit: "bytes", done: 0, total: 10 });
      expect(came).toBe(0);
      yield* c.report.progress({ unit: "bytes", done: 4, total: 10 });
      yield* c.report.progress({ unit: "bytes", done: 5, total: 10 });
      expect([came, told]).toEqual([1, [false, undefined]]);
      // Its site began it again unasked, which is told with the bytes that follow.
      yield* c.report.beganAgain!("cannot");
      expect(came).toBe(1);
      yield* c.report.progress({ unit: "bytes", done: 1, total: 10 });
      expect([came, told]).toEqual([2, [true, "cannot"]]);
      expect((yield* h.finish(c, { error })).e).toEqual({ _tag: "stopped" });
      yield* TestClock.adjust("10 minutes");
      yield* fetch("before", true);
      const other = { ...failing({ _tag: "start_over" }), code: "another_file" };
      expect((yield* h.finish(yield* h.call, { error: other })).e).toEqual({
        _tag: "start_over",
        why: "another",
      });
      // Bug: a list's entry, which nobody is asked about, was looked up again
      // and again, and never came.
      yield* TestClock.adjust("10 minutes");
      yield* h.fetch("entry", "example.org", data);
      yield* Deferred.fail((yield* h.call).end, other);
      const begun = yield* h.call;
      expect(begun.fresh).toBe(true);
      expect((yield* h.finish(begun, { ok: [] })).e._tag).toBe("done");
    }),
);

// A site with no rule that refuses with a plain 403 says neither "not from
// this network" nor "signed-in people only".  The account may tell the two
// apart, and is a person's: a site that did refuse the network must see it
// from there once, not once for each download or retry.
const bareSetup = Effect.gen(function* () {
  const h = yield* setup;
  yield* h.otherSites({ pause: 1000 });
  const refusal = { error: failing({ _tag: "cooldown", on: "site", blocked: true }) };
  const at = (task: string) => `https://example.org/${task}`;
  // One that lasts and one a site renews, which page code can't read, and a
  // counter that every visit changes.
  const signIn = (value: string, visit = "1") =>
    h.push("example.org", [
      { name: "sid", value, domain: ".example.org", path: "/", httpOnly: true },
      { name: "token", value: visit, domain: ".example.org", path: "/", httpOnly: true },
      { name: "visits", value: visit, domain: ".example.org", path: "/" },
    ]);
  const signedIn = (c: Call) => c.run.cookies !== undefined;
  // The task's look-up some seconds on, past the site's and the account's
  // spacing, and past every slot.
  const offered = (task: string, x: Parameters<typeof h.probe>[2] = {}) =>
    Effect.andThen(TestClock.adjust("5 seconds"), h.probe(task, at(task), { extra: 1, ...x }));
  // Its look-up's first request and how the step ended, or went on.
  const asks = (task: string, x: Parameters<typeof h.probe>[2] = {}) =>
    Effect.gen(function* () {
      expect(yield* offered(task, x)).toEqual({ _tag: "started" });
      const c = yield* h.call;
      expect(c.link).toBe(at(task));
      return c;
    });
  // Refused signed out, some seconds after it asked, so nothing paces what follows.
  const refused = (c: Call) =>
    Effect.andThen(TestClock.adjust("5 seconds"), Deferred.fail(c.end, refusal.error));
  return {
    ...h,
    get sites() {
      return h.sites;
    },
    at,
    refusal,
    signIn,
    signedIn,
    offered,
    asks,
    refused,
  };
});
const oneTries = { _tag: "hold", hold: { code: "after_trial", params: { site: "example.org" } } };
const blockedBoth = {
  code: "blocked",
  params: {
    site: "example.org",
    tried: [
      { identity: "anonymous", answer: "refused" },
      { identity: "signed_in", answer: "refused" },
    ],
  },
};

// Links to files at a site with no rule, each refused with no more than a
// status, and what the account answers them.
const fileSetup = Effect.gen(function* () {
  const h = yield* bareSetup;
  const error = failing({ _tag: "cooldown", on: "site", blocked: true, oneFile: true });
  const press = Effect.map(Clock.currentTimeMillis, (ms) => ms * 1000);
  const offered = (name: string, x: Parameters<typeof h.offered>[1] = {}) =>
    h.offered(`${name}.mp4`, x);
  /** Refused signed out, it waits, or goes on with the account at once. */
  const refusedOut = (name: string, x: Parameters<typeof h.offered>[1] = {}) =>
    Effect.gen(function* () {
      const c = yield* h.asks(`${name}.mp4`, x);
      expect(h.signedIn(c), `${name} asks signed out`).toBe(false);
      yield* TestClock.adjust("5 seconds");
      yield* Deferred.fail(c.end, error);
    });
  /** The next request, which is the account's, and how its look-up ends. */
  const account = (name: string, answer: "opens" | "refuses") =>
    Effect.gen(function* () {
      const c = yield* h.call;
      expect([c.link, h.signedIn(c)]).toEqual([h.at(`${name}.mp4`), true]);
      return (yield* h.finish(c, answer === "opens" ? { ok: fileAt(c.link) } : { error })).e;
    });
  const ended = Effect.map(Queue.take(h.ended), ({ e }) => e);
  /** A person's own link, looked at again for a download that holds part of it. */
  const own = (name: string, x: { readonly read?: boolean; readonly tryAt?: number } = {}) =>
    Effect.andThen(
      TestClock.adjust("1 minute"),
      h.sites.lookAgain(
        h.step(`${name}.mp4`, "probe"),
        {
          link: h.at(`${name}.mp4`),
          item: { site: "example.org", id: name },
          downloader: "fake",
          picks: [{ format: "f", parts: ["file:1"] }],
          folder: h.dir,
          newLink: false,
          readSignedIn: x.read === true,
        },
        h.onEnd(name) as never,
        1,
        x.tryAt,
      ),
    );
  /** Closed to the account: it was refused three different links in a row. */
  const closed = (names: ReadonlyArray<string> = ["x", "y", "z"]) =>
    Effect.gen(function* () {
      for (const name of names) {
        yield* refusedOut(name);
        yield* account(name, "refuses");
      }
      yield* TestClock.adjust("1 hour"); // the third holds the site
    });
  return {
    ...h,
    get sites() {
      return h.sites;
    },
    error,
    press,
    offered,
    refusedOut,
    account,
    ended,
    own,
    closed,
  };
});
const started = { _tag: "started" };
const waitsForPerson = { _tag: "hold", hold: { code: "sign_in", tryNow: true } };

// Bug: with a sign-in at the site, an expired link to a file asked for another
// sign-in alone.
it.effect(
  "a link to a file that its site refuses with the account too waits as a refused link, for a person who is signed in there",
  () =>
    Effect.gen(function* () {
      const h = yield* fileSetup;
      yield* h.signIn("v");
      yield* h.refusedOut("a");
      expect(yield* h.account("a", "refuses")).toMatchObject({
        hold: { code: "sign_in", params: { why: "link_refused_signed_in" }, tryNow: true },
      });
    }),
);

// Bug: a dead link that tried the account first held up every good one.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["before them", "before"],
  ["after them", "after"],
  ["before them but Off, and turned on after", "off"],
] as const)(
  "of links to files a site with no rule refuses, one at a time tries the account; refused for a dead one, it goes on to the next, and once it opens one the rest follow: signed in %s",
  ([, when]) =>
    Effect.gen(function* () {
      const h = yield* fileSetup;
      if (when !== "after") yield* h.signIn("v");
      if (when === "off") h.signInSettings.mode = "off";
      yield* h.refusedOut("dead");
      if (when !== "before") {
        expect(yield* h.ended).toMatchObject({ _tag: "hold", hold: { code: "sign_in" } });
        yield* h.refusedOut("good");
        expect(yield* h.ended).toMatchObject({ _tag: "hold", hold: { code: "sign_in" } });
        // With none there it waits on, asking nothing, after a restart too.
        yield* h.restart;
        expect(yield* h.offered("dead")).toMatchObject(waitsForPerson);
        if (when === "off") h.signInSettings.mode = "auto";
        else yield* h.signIn("v");
        expect(yield* h.offered("dead")).toEqual(started);
      }
      const c = yield* h.call;
      expect(h.signedIn(c)).toBe(true);
      expect(yield* h.offered("good")).toMatchObject(oneTries);
      expect((yield* h.finish(c, { error: h.error })).e).toMatchObject(waitsForPerson);
      if (when === "before") yield* h.refusedOut("good");
      else expect(yield* h.offered("good")).toEqual(started);
      expect(yield* h.account("good", "opens")).toMatchObject({ _tag: "done" });
      expect(yield* h.offered("dead")).toMatchObject(waitsForPerson);
    }),
);

it.effect(
  "an account refused for three links to files in a row is tried for no other, nor after a restart, and each waits for the person; Try now on all of them tries it three times more at most, one of them for a link it hasn't answered, and a look-up let through once more",
  () =>
    Effect.gen(function* () {
      const h = yield* fileSetup;
      yield* h.signIn("v");
      yield* h.closed();
      const waiting = ["d", "e", "f"];
      for (const name of waiting) {
        yield* h.refusedOut(name);
        expect(yield* h.ended).toMatchObject(waitsForPerson);
      }
      yield* h.restart;
      const all = ["x", "y", "z", ...waiting];
      for (const name of all) expect(yield* h.offered(name)).toMatchObject(waitsForPerson);

      const tryAt = yield* h.press;
      const tried: Array<string> = [];
      for (const name of all) {
        yield* TestClock.adjust("10 seconds");
        if ((yield* h.offered(name, { tryAt }))._tag !== "started") continue;
        tried.push(name);
        yield* h.account(name, "refuses");
      }
      expect(tried).toEqual(["x", "y", "d"]);
      for (const name of all)
        expect(yield* h.offered(name, { tryAt })).toMatchObject(waitsForPerson);

      yield* h.finish(yield* h.asks("page"), { ok: probed(h.at("page")) });
      expect(yield* h.offered("x")).toMatchObject(waitsForPerson);
      expect(yield* h.offered("e")).toEqual(started);
      yield* h.account("e", "refuses");
      expect(yield* h.offered("f")).toMatchObject(waitsForPerson);
      expect(yield* Queue.size(h.calls)).toBe(0);
    }),
);

// Bug: a download the account had opened waited, or ended as a link that
// stopped working, once the account was refused other links.
it.effect(
  "a download the account opened goes on with it once it was refused for other links, after a restart too: as a list's entry that became a download, and after a Retry, where the site refuses it signed out again; with the sign-in Off, refused so, it waits for it",
  () =>
    Effect.gen(function* () {
      const h = yield* fileSetup;
      const item = { site: "example.org", id: "mine" };
      // Asked after a restart, which forgets what was read a moment ago.
      const asks = (task: string, epoch = 1) =>
        Effect.gen(function* () {
          yield* h.restart;
          yield* TestClock.adjust("1 minute");
          return yield* h.probe(task, h.at("mine.mp4"), { item, extra: 1, epoch });
        });
      const refusedSignedOut = Effect.gen(function* () {
        const c = yield* h.call;
        expect(h.signedIn(c)).toBe(false);
        yield* TestClock.adjust("5 seconds");
        yield* Deferred.fail(c.end, h.error);
      });
      yield* h.signIn("v");
      expect(yield* asks("list")).toEqual(started);
      yield* refusedSignedOut;
      expect(yield* h.account("mine", "opens")).toMatchObject({ _tag: "done" });
      yield* h.closed();

      expect(yield* asks("list")).toEqual(started);
      yield* h.account("mine", "opens");
      yield* h.sites.itemMoves("list", "entry", 1, item);
      expect(yield* asks("entry")).toEqual(started);
      yield* h.account("mine", "opens");
      yield* h.closed(["p", "q", "r"]);
      expect(yield* asks("entry", 2)).toEqual(started);
      yield* refusedSignedOut;
      yield* h.account("mine", "opens");

      h.signInSettings.mode = "off";
      expect(yield* asks("entry", 2)).toEqual(started);
      yield* refusedSignedOut;
      expect(yield* h.ended).toMatchObject({ _tag: "hold", hold: { code: "sign_in" } });
      expect(yield* asks("entry", 2)).toMatchObject(waitsForPerson);
      h.signInSettings.mode = "auto";
      expect(yield* asks("entry", 2)).toEqual(started);
      expect(yield* h.account("mine", "opens")).toMatchObject({ _tag: "done" });
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["ends as stopped", false],
  ["waits for the person where the account read the download", true],
] as const)(
  "a person's own link that stopped working asks for its turn with the account, again after a pause; where the account was refused for three others it %s",
  ([, read]) =>
    Effect.gen(function* () {
      const h = yield* fileSetup;
      yield* h.signIn("v");
      // Paused while it has the turn, it asks for it anew.
      yield* h.own("own");
      const first = yield* h.call;
      yield* TestClock.adjust("5 seconds");
      yield* Deferred.fail(first.end, h.error);
      expect(h.signedIn(yield* h.call)).toBe(true);
      yield* h.sites.stop(h.step("own.mp4", "probe"));
      yield* h.closed();
      yield* h.own("own", { read });
      const c = yield* h.call;
      expect(h.signedIn(c)).toBe(false);
      const { e } = yield* h.finish(c, { error: h.error });
      if (!read) {
        expect(e).toEqual({ _tag: "stopped" });
        return;
      }
      expect(e).toMatchObject(waitsForPerson);
      expect(yield* h.own("own", { read })).toMatchObject(waitsForPerson);
      yield* h.own("own", { read, tryAt: yield* h.press });
      expect(yield* h.account("own", "opens")).toMatchObject({ _tag: "done" });
    }),
);

it.effect(
  "of many downloads refused at once at a site with no rule, one uses the account until its answer is in, across a restart too; refused with it, the site is blocked, and no retry, new download, Try now or restart uses that account there again",
  () =>
    Effect.gen(function* () {
      const h = yield* bareSetup;
      yield* h.signIn("v");
      const tasks = Array.from({ length: 40 }, (_, i) => `t${i}`);
      const calls = [];
      for (const t of tasks) {
        // As fast as the site's spacing lets them, so all are still asking.
        yield* TestClock.adjust("2 seconds");
        yield* h.probe(t, h.at(t), { extra: tasks.length });
        calls.push(yield* h.call);
      }
      expect(calls.some(h.signedIn)).toBe(false);
      yield* TestClock.adjust("5 seconds");
      for (const c of calls) yield* Deferred.fail(c.end, h.refusal.error);
      const first = yield* h.call;
      expect(h.signedIn(first)).toBe(true);
      const rest = [];
      for (const _ of tasks.slice(1)) rest.push(yield* h.end);
      for (const { e } of rest) expect(e).toMatchObject(oneTries);
      expect(yield* Queue.size(h.calls)).toBe(0);

      yield* h.restart;
      const waiting = rest.map((r) => r.task);
      for (const t of waiting.slice(0, 5)) expect(yield* h.offered(t)).toMatchObject(oneTries);
      const mine = tasks.find((t) => !waiting.includes(t))!;
      const again = yield* h.asks(mine);
      expect(h.signedIn(again)).toBe(true);
      expect(yield* h.offered(waiting[5]!)).toMatchObject(oneTries);
      const { e } = yield* h.finish(again, h.refusal);
      expect(e).toMatchObject({ hold: { ...blockedBoth, tryNow: true } });
      // Using it always is still the person's to choose.
      expect(e).toMatchObject({ hold: { followsUse: true } });
      const held = yield* h.offered(waiting[0]!);
      expect(held).toMatchObject({ _tag: "hold", hold: blockedBoth });

      // Each asks signed out and is refused, which is only the block now.
      const signedOut = (task: string, x: Parameters<typeof h.probe>[2] = {}) =>
        Effect.gen(function* () {
          const c = yield* h.asks(task, x);
          expect(h.signedIn(c)).toBe(false);
          expect(yield* h.finish(c, h.refusal)).toMatchObject({
            // It goes on naming the account's try, but where Try now's own says more.
            e: { hold: x.tryAt === undefined ? blockedBoth : { code: "blocked" } },
          });
        });
      yield* signedOut(waiting[0]!, { tryAt: yield* h.stamp });
      const later = TestClock.adjust("6 hours");
      yield* later;
      yield* signedOut(waiting[1]!);
      yield* later;
      yield* signedOut(waiting[2]!, { epoch: 2 });
      yield* later;
      yield* signedOut("new");
      yield* h.restart;
      yield* later;
      yield* signedOut(waiting[3]!);
      // Another visit makes the account no other.
      yield* h.signIn("v", "2");
      yield* later;
      yield* signedOut("newer");
      // Another sign-in does.
      yield* h.signIn("w", "3");
      yield* later;
      yield* h.refused(yield* h.asks("newest"));
      expect(h.signedIn(yield* h.call)).toBe(true);
    }),
);

it.effect(
  "a download a site with no rule refused signed out is read with the account and leaves no block; those refused meanwhile follow with it, the next starts signed out, and once the site lets a look-up through, an account it refused is tried again",
  () =>
    Effect.gen(function* () {
      const h = yield* bareSetup;
      yield* h.signIn("v");
      const [a, b] = [yield* h.asks("a"), yield* h.asks("b")];
      yield* h.refused(a);
      const read = yield* h.call;
      yield* h.refused(b);
      expect(yield* h.end).toMatchObject({ task: "b", e: oneTries });
      // Nor does one that hasn't asked yet ask a site that may refuse it.
      expect(yield* h.offered("c")).toMatchObject(oneTries);
      expect(yield* h.finish(read, { ok: probed(h.at("a")) })).toMatchObject({
        task: "a",
        e: { _tag: "done", value: { fetchData: { identity: "signed_in" } } },
      });
      const follows = yield* h.asks("b");
      expect(h.signedIn(follows)).toBe(true);
      yield* h.finish(follows, { ok: probed(h.at("b")) });
      const next = yield* h.asks("c");
      expect(h.signedIn(next)).toBe(false);
      const open = yield* h.asks("open");
      yield* h.refused(next);
      const refusedToo = yield* h.call;
      expect(h.signedIn(refusedToo)).toBe(true);
      yield* h.finish(refusedToo, h.refusal);
      // Sent before the account was refused, it says nothing of it.
      yield* h.finish(open, { ok: probed(h.at("open")) });
      yield* TestClock.adjust("1 hour");
      const still = yield* h.asks("d");
      expect(yield* h.finish(still, h.refusal)).toMatchObject({ e: { hold: { code: "blocked" } } });
      yield* TestClock.adjust("1 hour");
      yield* h.finish(yield* h.asks("public"), { ok: probed(h.at("public")) });
      yield* h.refused(yield* h.asks("e"));
      expect(h.signedIn(yield* h.call)).toBe(true);
    }),
);

it.effect(
  "the account isn't tried for a plain refusal at a site with a rule, for a video opened to watch, or where the site's sign-in is Off",
  () =>
    Effect.gen(function* () {
      const h = yield* bareSetup;
      yield* h.signIn("v");
      const name = rules.sessionCookiesOf("vimeo")[0] ?? "sid";
      yield* h.push("vimeo", [{ name, value: "v", domain: ".vimeo.com", path: "/" }]);
      const blocked = { e: { hold: { code: "blocked" } } };
      yield* h.probe("ruled", "https://vimeo.com/1");
      const ruled = yield* h.call;
      yield* TestClock.adjust("1 minute");
      expect(yield* h.finish(ruled, h.refusal)).toMatchObject(blocked);
      const watched = yield* h.asks("watched", { watching: true });
      expect(yield* h.finish(watched, h.refusal)).toMatchObject(blocked);
      yield* TestClock.adjust("1 hour");
      h.signInSettings.mode = "off";
      expect(yield* h.finish(yield* h.asks("off"), h.refusal)).toMatchObject(blocked);
    }),
);

it.effect(
  "a download that waits while another tries the account takes its place once that one stops or its site no longer answers; an account refused in other words, as by a check that it is a person, isn't tried by the next either, nor again by the one that tried it",
  () =>
    Effect.gen(function* () {
      const h = yield* bareSetup;
      yield* h.signIn("v");
      const [a, b] = [yield* h.asks("a"), yield* h.asks("b")];
      yield* h.refused(a);
      expect(h.signedIn(yield* h.call)).toBe(true);
      yield* h.refused(b);
      const { e } = yield* h.end;
      expect(e).toMatchObject(oneTries);
      yield* h.sites.stop(h.step("a", "probe"));
      expect(woke(h.keys, e as never)).toBe(true);
      const silent = { error: failing({ _tag: "backoff", noAnswer: true }) };
      const lost = yield* h.asks("b");
      expect(h.signedIn(lost)).toBe(true);
      yield* h.finish(lost, silent);
      const waits = yield* h.offered("c");
      expect(waits).toMatchObject(oneTries);
      yield* TestClock.adjust("1 minute");
      h.set.hostAnswers = false;
      h.keys.length = 0;
      expect(yield* h.finish(yield* h.asks("b"), silent)).toMatchObject({
        e: { hold: { code: "no_answer" } },
      });
      expect(woke(h.keys, waits as never)).toBe(true);
      h.set.hostAnswers = true;
      yield* TestClock.adjust("1 minute");
      const tried = yield* h.asks("b");
      expect(h.signedIn(tried)).toBe(true);
      expect(yield* h.offered("c")).toMatchObject(oneTries);
      const block = {
        code: "blocked",
        params: { tried: [{ answer: "refused" }, { answer: "turned_away" }] },
      };
      const turnedAway = { error: failing({ _tag: "downloader", why: "turned_away" }) };
      expect(yield* h.finish(tried, turnedAway)).toMatchObject({ e: { hold: block } });
      expect(yield* h.offered("c")).toMatchObject({ hold: block });
      // Nor by the one that tried it, once the site renewed a cookie and the
      // core started again.
      yield* h.signIn("v", "2");
      yield* h.restart;
      yield* TestClock.adjust("8 hours");
      const again = yield* h.asks("b");
      expect(h.signedIn(again)).toBe(false);
      expect(yield* h.finish(again, h.refusal)).toMatchObject({ e: { hold: block } });
    }),
);

it.effect(
  "a page no downloader read with the account isn't tried with it again once the site refused that account to another download, nor does a link with nothing to download there keep the others from it",
  () =>
    Effect.gen(function* () {
      const h = yield* bareSetup;
      yield* h.signIn("v");
      // Every downloader that reads the link answers `why` with the account.
      const ends = (task: string, why: "no_reader" | "unreadable") =>
        Effect.gen(function* () {
          yield* h.refused(yield* h.asks(task));
          for (;;) {
            const c = yield* h.call;
            expect(h.signedIn(c)).toBe(true);
            yield* Deferred.fail(c.end, failing({ _tag: "downloader", why }));
            yield* TestClock.adjust("1 minute");
            if ((yield* Queue.size(h.calls)) === 0) return (yield* h.end).e;
          }
        });
      expect(yield* ends("text", "no_reader")).toMatchObject({
        failure: { code: "unsupported_link" },
      });
      expect(yield* ends("broken", "unreadable")).toMatchObject({ hold: { code: "page_unread" } });
      yield* h.refused(yield* h.asks("other"));
      const other = yield* h.call;
      expect(h.signedIn(other)).toBe(true);
      expect(yield* h.finish(other, h.refusal)).toMatchObject({ e: { hold: blockedBoth } });
      yield* TestClock.adjust("12 hours");
      expect(h.signedIn(yield* h.asks("broken"))).toBe(false);
    }),
);

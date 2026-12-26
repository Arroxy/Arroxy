// Route liveness, part of Host: whether the network path a request goes
// out on answers at all, for every download the core makes, a site's
// attempt and Host's own setup of a tool alike (ARCHITECTURE.md, Failures,
// "An error met while the step's route is down").  So a step waiting for a
// tool on a dead proxy holds `route_down` too, spending none of the
// setup's tries, and the manifest's own fetch waits for the route's
// recheck rather than an hour.
//
// A route is down when its proxy takes no connection, or its address is
// none Arroxy can go out on (`readProxyAddress`), which holds as
// `proxy_unusable` where a person set it, one check shared by
// every request on it, made again 30 seconds after the last (`RECHECK`),
// so the direct route never is down; on it a machine offline finds its
// hosts quiet (below).  A
// proxy is checked when a request through it failed as one that may pass,
// and found down it holds every request on it with `route_down`, before
// any tool, slot or request; the first request offered once the last
// check is `RECHECK` old checks again, for every step held on it
// (`Hold.wakes`), waking them all once it answers.  One that answers but
// refuses the account its address has, or wants one where it has none, holds
// them all the same as `proxy_refused`, since only a person can put that right:
// it is asked again after a Try now, or an hour (`REFUSED_RECHECK`).  What is
// down lives only in memory: a new core checks afresh.
//
// Host liveness is the same per host on a route, for every route, the
// direct one included: a step's second request in a row to a host that got
// no answer makes the host quiet, and while it is, each step bound there
// waits (`no_answer`) without starting its tool.  The first step offered
// once the host's wait is over has it checked with one HEAD through the
// route, which no offer waits on: every step holds meanwhile.  A check
// that passes lets one step out alone, as the host's trial, as does a
// direct check that fails on a link host the name servers say doesn't
// exist, whose tool then fails it as not found (`host_not_found`):
// its first bytes, or any word of the site's own, wake every step waiting
// on the host, and its silence makes the wait before the next check longer
// (10 s, 30 s, then each minute), which a failed check doesn't.  Once that
// wait is over every step is woken too, since one that waited behind a trial
// has no time of its own (`wakeWhenDue`).  Why: the
// network coming back moves every download within seconds with no one acting,
// an offline computer starts no tool, and a site the network blocks by name
// costs one try a minute, never one per download.  An OS online event would
// do neither: Node has none, the daemon runs without Electron's, and no
// interface changes when a router or a VPN comes back.

import Undici from "@effect/platform-node/Undici";
import { Deferred, Duration, Effect, Exit } from "effect";
import { closingDead, type Looks } from "./connections.ts";
import { linkHostMissing, type Unresolved } from "./hostNames.ts";
import { readProxyAddress } from "./proxyAddress.ts";
import { addressOf } from "./proxyApps.ts";
import { proxyState } from "./proxyCheck.ts";
import type { Route } from "./settings.ts";
import type { Hold } from "./model.ts";
import { type Micros, now } from "./time.ts";

// The key a route's state goes by: one per proxy URL.
export const routeKey = (r: Route) => (r._tag === "direct" ? "direct" : r.url);
// The route's kind, as the contract names it.
export const routeKind = (r: Route) =>
  r._tag === "direct" ? "direct" : readProxyAddress(r.url).kind;
// Whether a proxy's address has an account to sign in to it with.
const hasAccount = (r: Route) => {
  const read = r._tag === "direct" ? undefined : readProxyAddress(r.url);
  return read?._tag === "usable" && read.account !== undefined;
};
// The route as a downloader's tools take it: a proxy address with its
// scheme, in a form yt-dlp and gallery-dl both read.  An address no
// request can go out on, whose steps hold before any runs (`gate`), is a
// proxy nothing listens on, never one a tool could read as direct.
export const toolsRoute = (r: Route): Route => {
  if (r._tag === "direct") return r;
  const read = readProxyAddress(r.url);
  return { _tag: "proxy", url: read._tag === "usable" ? read.tools : CLOSED };
};
// A proxy address that takes no connection: the discard port on loopback.
const CLOSED = "http://127.0.0.1:9";
// What sends requests on `route`: none, a SOCKS proxy or an HTTP one.
// `direct` are the direct route's own options, such as a guarded lookup;
// `apart` gives each request under way a connection of its own (HTTP/1.1),
// where HTTP/2 would share one, on every route.  A dead connection is closed
// (connections.ts; `looks`), except through a SOCKS proxy, where undici gives
// each request one of its own.  The connection to an HTTPS
// proxy is never HTTP/2: the client asks for its tunnels in HTTP/1.1 alone, and
// with a proxy that picks HTTP/2 it connects again and again without end.
// An address no request can go out on gets one that fails every request
// (its steps hold before any is sent: `gate`), never one that goes direct.
export const dispatcherFor = (
  route: Route,
  direct: Undici.Agent.Options = {},
  apart = false,
  looks?: Looks,
): Undici.Dispatcher => {
  const shared = { ...closingDead(looks), ...(apart ? { allowH2: false } : {}) };
  if (route._tag === "direct") return new Undici.Agent({ ...direct, ...shared });
  const read = readProxyAddress(route.url);
  if (read._tag === "unusable")
    return new Undici.Agent({
      connect: (_, callback) =>
        callback(
          // Coded as a proxy nothing listens on: nothing answered (http.ts).
          Object.assign(new Error(`A proxy address Arroxy can't use: ${read.why}`), {
            code: "ECONNREFUSED",
          }),
          null,
        ),
    });
  return read.kind === "socks_proxy"
    ? new Undici.Socks5ProxyAgent(read.agent)
    : new Undici.ProxyAgent({ uri: read.agent, proxyTls: { allowH2: false }, ...shared });
};
// The key a change of the route setting emits, which every hold bound to a
// route also wakes on.
export const ROUTE_KEY = "route";

// How long a route found down stays so before a request offered then
// checks it again.
export const RECHECK = 30 * 1_000_000;
// The same for a proxy that refused the account: some lock one that is tried
// wrongly often.
const REFUSED_RECHECK = 3600 * 1_000_000;

/**
 * When Host's own work that `hold`, a route's, keeps waiting looks at its route
 * again: within `RECHECK`, however long the hold lasts, since what it needs may
 * go another way by then, or its proxy take the account after another's Try now.
 * A look asks the proxy nothing before its time (`gate`).
 */
export const lookAgainAt = (hold: Hold, at: Micros) =>
  Math.max(at, Math.min(hold.until ?? Infinity, at + RECHECK));

// Whether a site's host answers on a route at all: any HTTP answer to a
// HEAD of its root, through the route, within 5 seconds.  A refusal or an
// error page is an answer; only silence isn't.
export const hostAnswers = (route: Route, origin: string) =>
  Effect.promise(async () => {
    const dispatcher = dispatcherFor(route);
    try {
      await Undici.request(origin, {
        method: "HEAD",
        dispatcher,
        signal: AbortSignal.timeout(5000),
      }).then((r) => r.body.dump());
      return true;
    } catch {
      return false;
    } finally {
      void dispatcher.destroy();
    }
  });

// How long a quiet host waits before the next check, by how many of its
// checks in a row passed but whose one step still got no answer: a
// network that blocks the site by name costs one step's try a minute.
const QUIET_WAITS = [10, 30, 60].map((s) => s * 1_000_000);

// How long a passed check lets a step out: past it, as when the host's one
// step was paused meanwhile, the host is checked again.  Long, since a step
// may wait for its slot between a check and its pass, and a pass that ended
// first would have it wait for a slot again for good.
const PASS_KEPT = 3600 * 1_000_000;

// How long a passed check is kept for a step whose Try now waited for it,
// which may be paused or held on something else by then.
const PRESSED_FIRST = 1_000_000;

// What a step waiting on a quiet host is told: since when it is quiet,
// when it asks again, absent while a trial is out, which wakes it by its
// key, and the keys that wake it.  `answered`: the step was the host's
// trial, so the host answered a check (or its name is unknown) just before
// the step's request got no answer.  `trying`: a Try now of the step's own
// waits for its answer.
export interface QuietHold {
  readonly since: Micros;
  readonly answered?: true;
  readonly until?: Micros;
  readonly keys: ReadonlyArray<string>;
  readonly trying?: boolean;
}

// How a step's request to a host ended, as Sites tells it: the host
// answered (its first bytes, or any word of the site's own), the request
// got none (`inRow`: the step's requests in a row that got none, this one
// included), or the step ended with no word on the host either way, as a
// pause, a hold met after the gate or a downloader that sent nothing.
export type HostEnd =
  | { readonly _tag: "answered"; readonly route: Route; readonly origin: string }
  | {
      readonly _tag: "silent";
      readonly route: Route;
      readonly origin: string;
      readonly inRow: number;
      readonly at: Micros;
      readonly stamp: Micros; // the core's stamp time now, which a Try now is read against
    }
  | { readonly _tag: "none" };

// `onKey` wakes the steps held on a key.  `answers`, a check of a host on
// a route, is a HEAD through it by default; `hostMissing`, whether a link's
// host doesn't exist, asks the name servers; a test gives its own of each.
export const makeRoutes = (
  onKey: (key: string) => Effect.Effect<void>,
  answers: (route: Route, origin: string) => Effect.Effect<boolean> = hostAnswers,
  hostMissing: (unresolved: Unresolved) => Effect.Effect<boolean> = linkHostMissing,
) => {
  // Host liveness: each host whose steps got no answer on a route, by
  // route and origin; `checked` is when its last check began and `stamp`
  // the stamp up to which every Try now has had its answer, `running` that
  // check's end while it runs, `passed` when it passed, until a step goes out,
  // `pressed` that a Try now waits for it, `trial` the step that went out,
  // `wait` an index into `QUIET_WAITS`.
  interface Quiet {
    since: Micros;
    checked: Micros;
    stamp: Micros;
    wait: number;
    running?: Deferred.Deferred<void> | undefined;
    passed?: Micros | undefined;
    pressed?: boolean;
    trial?: string | undefined;
  }
  const quiet = new Map<string, Quiet>();
  const quietKey = (route: Route, origin: string) => `${routeKey(route)} ${origin}`;
  const hostUpKey = (key: string) => `host-up:${key}`;
  const trialKey = (key: string) => `host-trial:${key}`;
  // Of the steps whose Try now waits for its answer: a passed check
  // wakes every step, but a pass of the queue may skip one with no key the
  // others lack, and a failed check wakes these alone, since it answers a
  // Try now made before it and one made since brings the next.
  const triedKey = (key: string) => `host-tried:${key}`;
  const untilOf = (q: Quiet, at: Micros) => {
    if (q.trial !== undefined) return undefined;
    // Asked again after a wait more, where the check's end doesn't wake it.
    if (q.running !== undefined) return at + QUIET_WAITS[q.wait]!;
    if (q.passed !== undefined) return q.passed + PRESSED_FIRST;
    return q.checked + QUIET_WAITS[q.wait]!;
  };
  // Whether the wait since a quiet host's last check is over.  Checked while
  // the clock ran ahead, it is as soon as that is set right; a step may read
  // its time a moment before another's check.
  const isDue = (q: Quiet, at: Micros) =>
    at < q.checked - QUIET_WAITS[0]! || at >= q.checked + QUIET_WAITS[q.wait]!;
  const quietHold = (key: string, q: Quiet, at: Micros, pressed = false): QuietHold => {
    const until = untilOf(q, at) as Micros | undefined;
    return {
      since: q.since,
      ...(until === undefined ? {} : { until }),
      keys: [hostUpKey(key), trialKey(key), ...(pressed ? [triedKey(key)] : []), ROUTE_KEY],
      ...(pressed ? { trying: true } : {}),
    };
  };
  // Wakes the steps waiting on a quiet host when it may be asked again, unless
  // one brought a check before.  One that waits behind a trial has no time of
  // its own, and a pass of the queue may skip it for another that got a time,
  // which may be paused or removed before that comes: nothing else would wake it.
  // Never before the clock reads that time: a step offered a hair early would
  // get the same wait again, and no other wake.
  const wakeWhenDue = (key: string, q: Quiet) =>
    Effect.gen(function* () {
      const { checked } = q;
      const at = yield* now;
      const due = untilOf(q, at) ?? at;
      // Or once the clock was set back past it, when the step offered brings a
      // check (`isDue`): ten seconds more than that asks, since the
      // step reads the clock a moment later.
      const most = QUIET_WAITS[q.wait]! + 2 * QUIET_WAITS[0]!;
      const rest = Effect.map(now, (t) => (due - t > most ? 0 : Math.ceil(due - t)));
      yield* Effect.forkDetach(
        Effect.andThen(
          Effect.gen(function* () {
            for (let us = yield* rest; us > 0; us = yield* rest)
              yield* Effect.sleep(Duration.micros(BigInt(us)));
          }),
          Effect.suspend(() =>
            quiet.get(key) === q &&
            q.checked === checked &&
            q.trial === undefined &&
            q.running === undefined
              ? onKey(trialKey(key))
              : Effect.void,
          ),
        ),
      );
    });
  // Runs a quiet host's check, begun at `stamp`.  One that fails on a name
  // the name servers say doesn't exist lets a step out too, for its tool to
  // fail it as not found; one that breaks counts as failed.
  const runCheck = (key: string, q: Quiet, stamp: Micros, route: Route, origin: string) =>
    Effect.gen(function* () {
      const passed = yield* Effect.exit(
        Effect.flatMap(answers(route, origin), (ok) =>
          ok
            ? Effect.succeed(true)
            : hostMissing({ link: origin, direct: route._tag === "direct" }),
        ),
      );
      // The host answered a step meanwhile.
      if (quiet.get(key) !== q) return;
      q.running = undefined;
      if (Exit.isSuccess(passed) && passed.value) {
        q.passed = yield* now;
        yield* onKey(trialKey(key));
      } else {
        q.pressed = false;
        q.stamp = stamp;
      }
      yield* onKey(triedKey(key));
      yield* wakeWhenDue(key, q);
    });
  // Starts a quiet host's check, one a step brings at `at` and `stamp`, and
  // answers the hold that step waits for its end with.
  const startCheck = (
    key: string,
    q: Quiet,
    at: Micros,
    stamp: Micros,
    pressed: boolean,
    route: Route,
    origin: string,
  ) =>
    Effect.gen(function* () {
      q.checked = at;
      q.passed = undefined;
      q.pressed = pressed;
      const end = (q.running = yield* Deferred.make<void>());
      const held = quietHold(key, q, at, pressed);
      yield* Effect.forkDetach(
        Effect.ensuring(runCheck(key, q, stamp, route, origin), Deferred.succeed(end, undefined)),
        { startImmediately: true },
      );
      return held;
    });
  const hostWait = (
    route: Route,
    origin: string,
    at: Micros,
    stamp: Effect.Effect<Micros>,
    step: string,
    tryAt?: Micros,
  ): Effect.Effect<QuietHold | undefined> =>
    Effect.gen(function* () {
      const key = quietKey(route, origin);
      const wait = () => {
        const q = quiet.get(key);
        if (q === undefined || q.trial === step) return undefined;
        const pressed = (tryAt ?? -1) > q.stamp;
        if (q.trial !== undefined || q.running !== undefined) {
          if (pressed && q.running !== undefined) q.pressed = true;
          return quietHold(key, q, at, pressed);
        }
        if (q.passed !== undefined) return undefined;
        return pressed || isDue(q, at) ? { brings: q, pressed } : quietHold(key, q, at);
      };
      const first = wait();
      if (first === undefined || !("brings" in first)) return first;
      // A check answers a Try now made before it, even one the clock, set back
      // since, puts later: else that step would bring check after check.
      const stamped = Math.max(yield* stamp, tryAt ?? 0) as Micros;
      // Another step may have brought the check meanwhile.
      const then = wait();
      if (then === undefined || !("brings" in then)) return then;
      return yield* startCheck(key, then.brings, at, stamped, then.pressed, route, origin);
    });
  // The trial a step holds ends with no word on its host: its wait is over
  // now, so the next step offered checks the host again.
  const freeTrial = (step: string) =>
    Effect.flatMap(now, (at) =>
      Effect.forEach(
        [...quiet].filter(([, q]) => q.trial === step),
        ([key, q]) => {
          q.trial = undefined;
          q.checked = at - QUIET_WAITS[q.wait]!;
          return onKey(trialKey(key));
        },
        { discard: true },
      ),
    );
  // `refused`: by a proxy that answers.  `tried`: the last Try now it was asked
  // again for.  `wakes`: a wake at the end of its hold's time is on its way.
  interface Down {
    readonly since: Micros;
    checked: Micros;
    readonly refused: boolean;
    tried?: Micros;
    wakes?: boolean;
  }
  const down = new Map<string, Down>();
  // A step may read its time a moment before another's check; much earlier, the
  // clock was set back.
  const isFresh = (d: Down, at: Micros) =>
    at >= d.checked - QUIET_WAITS[0]! && at < d.checked + (d.refused ? REFUSED_RECHECK : RECHECK);
  const upKey = (key: string) => `route-up:${key}`;
  // Asks a route's proxy, begun at `at`, and answers what is down of it, if
  // anything; one that is up wakes what waited for it.  Those who ask while it
  // is asked share that answer, so steps that fail together sign in to it once,
  // and it goes on when who asked stops waiting.
  const asking = new Map<string, Deferred.Deferred<Down | undefined>>();
  const ask = (route: Route & { readonly _tag: "proxy" }, at: Micros) =>
    Effect.suspend(() => {
      const key = routeKey(route);
      const under = asking.get(key);
      if (under !== undefined) return Deferred.await(under);
      const answer = Deferred.makeUnsafe<Down | undefined>();
      let found: Down | undefined;
      const asked = Effect.flatMap(proxyState(route.url), (state) => {
        // Whoever is woken below finds the check over.
        asking.delete(key);
        const was = down.get(key);
        if (state === "up") return down.delete(key) ? onKey(upKey(key)) : Effect.void;
        const refused = state === "refused";
        // One still down the same way stays as it is, with the wake it has.
        if (was?.refused === refused) {
          was.checked = at;
          found = was;
        } else {
          found = {
            since: at,
            checked: at,
            refused,
            ...(was?.tried === undefined ? {} : { tried: was.tried }),
          };
          down.set(key, found);
        }
        // Its wake is seen to here, as who asked may have stopped waiting.
        return Effect.asVoid(hold(route, found));
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() => {
            if (asking.get(key) === answer) asking.delete(key);
            return Deferred.succeed(answer, found);
          }),
        ),
      );
      return Effect.andThen(
        Effect.forkDetach(
          Effect.suspend(() => {
            asking.set(key, answer);
            return asked;
          }),
          { startImmediately: true },
        ),
        Deferred.await(answer),
      );
    });
  // A proxy of the computer's (the `system` route) is named as such.
  const holdOn = (route: Route & { readonly _tag: "proxy" }, d: Down): Hold => {
    if (d.refused)
      return {
        code: "proxy_refused",
        params: {
          route: routeKind(route),
          address: addressOf(route) ?? "",
          account: hasAccount(route),
          computer: route.computer === true,
        },
        since: d.since,
        until: d.checked + REFUSED_RECHECK,
        keys: [upKey(routeKey(route)), ROUTE_KEY],
        startNow: false,
        tryNow: true,
        spends: true,
      };
    const own = route.computer !== true;
    const read = own ? readProxyAddress(route.url) : undefined;
    // No check finds this one back: only another route ends the wait.
    if (read?._tag === "unusable")
      return {
        code: "proxy_unusable",
        params: { route: read.kind, why: read.why },
        since: d.since,
        keys: [ROUTE_KEY],
        startNow: false,
        tryNow: false,
      };
    const address = own ? addressOf(route) : undefined;
    return {
      code: own ? "route_down" : "system_proxy_down",
      params: {
        route: routeKind(route),
        ...(address === undefined ? {} : { known: true, address }),
      },
      since: d.since,
      until: d.checked + RECHECK,
      keys: [upKey(routeKey(route)), ROUTE_KEY],
      wakes: true,
      startNow: false,
      tryNow: false,
    };
  };
  // The hold of a step on a route that is down, whose keys wake at its time,
  // but for one refused, whose steps each wake by themselves an hour on.
  // Each hold given sees to that, so a step offered a hair early, which gets
  // the same hold again, has its wake too.  Never later than `RECHECK`, however
  // the clock was set meanwhile; whole, so none counts as on its way that isn't.
  const hold = (route: Route & { readonly _tag: "proxy" }, d: Down) =>
    Effect.gen(function* () {
      const held = holdOn(route, d);
      if (held.until === undefined || held.wakes !== true || d.wakes === true) return held;
      const key = routeKey(route);
      const wait = Math.min(RECHECK, Math.max(0, Math.ceil(held.until - (yield* now))));
      d.wakes = true;
      yield* Effect.forkDetach(
        Effect.andThen(
          Effect.sleep(Duration.micros(BigInt(wait))),
          Effect.suspend(() => {
            d.wakes = false;
            return down.has(key) ? onKey(upKey(key)) : Effect.void;
          }),
        ),
      );
      return held;
    }).pipe(Effect.uninterruptible);
  return {
    // Before a request on `route`: its hold while the route is down,
    // checked again once the last check is `RECHECK` old, or `REFUSED_RECHECK`
    // where the proxy refused the account, or at once for a Try now (`tryAt`)
    // made since.
    gate: (route: Route, at: Micros, tryAt?: Micros): Effect.Effect<Hold | undefined> =>
      Effect.gen(function* () {
        if (route._tag === "direct") return undefined;
        const key = routeKey(route);
        // An address no request can go out on, such as the computer's with
        // none while the OS has never answered (settings.ts, `computerRoute`)
        // or one the OS gives that Arroxy can't use, is down from its first
        // request.
        if (!down.has(key) && readProxyAddress(route.url)._tag === "unusable")
          down.set(key, { since: at, checked: at, refused: false });
        const d = down.get(key);
        if (d === undefined) return undefined;
        const pressed = d.refused && (tryAt ?? -1) > Math.max(d.checked, d.tried ?? -1);
        if (isFresh(d, at) && !pressed) return yield* hold(route, d);
        // Marked checked first, so the requests offered meanwhile hold.
        d.checked = at;
        if (pressed) d.tried = tryAt!;
        const still = yield* ask(route, at);
        return still === undefined ? undefined : yield* hold(route, still);
      }),
    // The hold of a route already known to be down, until it is to be checked
    // again: asked of nobody, so it never waits.
    known: (route: Route, at: Micros): Effect.Effect<Hold | undefined> =>
      Effect.suspend(() => {
        const d = route._tag === "direct" ? undefined : down.get(routeKey(route));
        return route._tag === "direct" || d === undefined || !isFresh(d, at)
          ? Effect.succeed(undefined)
          : hold(route, d);
      }),
    // After a request on `route` failed as one that may pass: its hold if
    // the route is down, as a check made now finds it, or one made since
    // its last recheck.
    downAfter: (route: Route, at: Micros): Effect.Effect<Hold | undefined> =>
      Effect.gen(function* () {
        if (route._tag === "direct") return undefined;
        const key = routeKey(route);
        const was = down.get(key);
        if (was !== undefined && isFresh(was, at)) return yield* hold(route, was);
        const d = yield* ask(route, at);
        return d === undefined ? undefined : yield* hold(route, d);
      }),
    // The wait `hostGate` gives a step until a check passed, asked before the
    // step queues for its site's turn or a slot: a check needs neither, and each
    // step would move from the host's wait to theirs and back at every check.
    // `stamp` is read only for a check the step brings.
    hostWait,
    // Before a step's request to `origin` on `route`: its wait while the
    // host is quiet.  Once the wait since the last check is over, or the
    // step's Try now (`tryAt`, a stamp, read as every Try now is) has had
    // no answer yet, the first step offered starts a check, one at a time
    // for each host, and holds as every other does until it ends: an offer
    // never waits on the network, since the queue makes one at a time.  A
    // check that passes lets one step out alone, as the host's trial, the
    // others waiting on its end: in the first second only one with a Try now
    // not answered yet, if one waited for the check, then any.  `"tried"`: the
    // step goes as the trial with a Try now of its own, so its end is that
    // try's.  A step let out that doesn't go after all ends it with `none`.
    // A step outside the queue, which no one offers again, waits for the
    // check with `checkEnd`.
    hostGate: (
      route: Route,
      origin: string,
      at: Micros,
      stamp: Micros,
      step: string,
      tryAt?: Micros,
    ): Effect.Effect<QuietHold | "tried" | undefined> =>
      Effect.gen(function* () {
        const held = yield* hostWait(route, origin, at, Effect.succeed(stamp), step, tryAt);
        if (held !== undefined) return held;
        const key = quietKey(route, origin);
        const q = quiet.get(key);
        if (q?.passed === undefined || q.trial === step) return undefined;
        const pressed = (tryAt ?? -1) > q.stamp;
        // Passed later than now: the clock was set back.
        q.passed = Math.min(q.passed, at) as Micros;
        if (at < q.passed + PASS_KEPT) {
          if (q.pressed === true && !pressed && at < q.passed + PRESSED_FIRST)
            return quietHold(key, q, at);
          q.trial = step;
          q.passed = undefined;
          q.pressed = false;
          return pressed ? "tried" : undefined;
        }
        return yield* startCheck(key, q, at, stamp, pressed, route, origin);
      }),
    // Until the check of `origin` on `route` that runs now, if any, ends.
    checkEnd: (route: Route, origin: string): Effect.Effect<void> =>
      Effect.suspend(() => {
        const running = quiet.get(quietKey(route, origin))?.running;
        return running === undefined ? Effect.void : Deferred.await(running);
      }),
    // A step's request ended (`HostEnd`): an answer wakes every step
    // waiting on the host; silence makes the host quiet from the step's
    // second request in a row that got none, or at once while it is
    // already quiet, and the step then waits on it (its hold returned),
    // its trial's silence making the wait before the next check longer,
    // which a failed check doesn't; and an end with no word frees the
    // step's trial.  A step's first silence on a host that answers holds
    // no host: it backs off on its own, as one passing timeout says
    // nothing.
    hostEnded: (step: string, end: HostEnd): Effect.Effect<QuietHold | undefined> =>
      Effect.gen(function* () {
        if (end._tag === "none") {
          yield* freeTrial(step);
          return undefined;
        }
        const key = quietKey(end.route, end.origin);
        const was = quiet.get(key);
        if (end._tag === "answered") {
          if (was !== undefined) {
            quiet.delete(key);
            yield* onKey(hostUpKey(key));
          }
          return undefined;
        }
        if (was === undefined && end.inRow < 2) return undefined;
        const q: Quiet =
          was === undefined
            ? { since: end.at, checked: end.at, stamp: end.stamp, wait: 0 }
            : was.trial === step
              ? {
                  since: was.since,
                  checked: end.at,
                  stamp: end.stamp,
                  wait: Math.min(was.wait + 1, QUIET_WAITS.length - 1),
                }
              : was;
        quiet.set(key, q);
        const hold = quietHold(key, q, end.at);
        // A host quiet again at once may have steps still waiting from before.
        if (was === undefined || was.trial === step) yield* wakeWhenDue(key, q);
        if (was?.trial !== step) return hold;
        yield* onKey(trialKey(key));
        return { ...hold, answered: true };
      }),
  };
};
export type Routes = ReturnType<typeof makeRoutes>;

/**
 * The route each of Host's own requests goes out on, by the URL it asks, as
 * `routeTo` (settings.ts) says, with its liveness.  `to` answers none while
 * the route setting can't be read.  `gate`, `known` and `downAfter` take the URLs a
 * piece of work may ask, any of which will do, such as the feeds: they hold
 * it only while the route to every one of them is down, so a host this
 * computer sends around its proxy is asked while the proxy is down.  `tryAt`:
 * the Try now the work is for.  A
 * redirect to a host whose route is down is a request that failed, held by
 * neither: only the URLs given are known before it is asked.
 */
export const currentRoute = (
  routes: Routes,
  routeTo: (url: string) => Effect.Effect<Route, unknown>,
) => {
  const to = (url: string) => Effect.orElseSucceed(routeTo(url), () => undefined);
  const all =
    (f: (route: Route, at: Micros, tryAt?: Micros) => Effect.Effect<Hold | undefined>) =>
    (urls: ReadonlyArray<string>, at: Micros, tryAt?: Micros) =>
      Effect.gen(function* () {
        let first: Hold | undefined;
        for (const url of urls) {
          const route = yield* to(url);
          const hold = route === undefined ? undefined : yield* f(route, at, tryAt);
          if (hold === undefined) return undefined;
          first ??= hold;
        }
        return first;
      });
  return {
    to,
    gate: all(routes.gate),
    known: all(routes.known),
    downAfter: all(routes.downAfter),
  };
};
export type CurrentRoute = ReturnType<typeof currentRoute>;

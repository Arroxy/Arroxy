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
// check is `RECHECK` old checks again, waking every step held on it once
// it answers.  What is down lives only in memory: a new core checks
// afresh.
//
// Host liveness is the same per host on a route, for every route, the
// direct one included: a step's second request in a row to a host that got
// no answer makes the host quiet, and while it is, each step bound there
// waits (`no_answer`) without starting its tool.  The first step offered
// once the host's wait is over checks it with one HEAD through the route,
// and a check that passes lets that step out alone, as the host's trial,
// as does a direct check that fails on a link host the name servers say
// doesn't exist, whose tool then fails it as not found (`host_not_found`):
// its first bytes, or any word of the site's own, wake every step waiting
// on the host, and its silence makes the wait before the next check longer
// (10 s, 30 s, then each minute), which a failed check doesn't.  Why: the network coming back moves every
// download within seconds with no one acting, an offline computer starts
// no tool, and a site the network blocks by name costs one try a minute,
// never one per download.  An OS online event would do neither: Node has
// none, the daemon runs without Electron's, and no interface changes when
// a router or a VPN comes back.

import * as net from "node:net";
import Undici from "@effect/platform-node/Undici";
import { Effect } from "effect";
import { closingDead, type Looks } from "./connections.ts";
import { linkHostMissing, type Unresolved } from "./hostNames.ts";
import { readProxyAddress } from "./proxyAddress.ts";
import type { Route } from "./settings.ts";
import type { Hold } from "./model.ts";
import { type Micros, now } from "./time.ts";

// The key a route's state goes by: one per proxy URL.
export const routeKey = (r: Route) => (r._tag === "direct" ? "direct" : r.url);
// The route's kind, as the contract names it.
export const routeKind = (r: Route) =>
  r._tag === "direct" ? "direct" : readProxyAddress(r.url).kind;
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

// Whether a proxy takes a connection at all: a TCP connection to its host
// and port, closed at once, given up after 5 seconds.  A proxy that takes
// none is down, whatever the sites behind it do.
const proxyAnswers = (url: string) =>
  Effect.callback<boolean>((resume) => {
    const read = readProxyAddress(url);
    if (read._tag === "unusable") return resume(Effect.succeed(false));
    const socket = net.connect({ host: read.host, port: read.port });
    const done = (ok: boolean) => {
      socket.destroy();
      resume(Effect.succeed(ok));
    };
    socket.setTimeout(5000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    return Effect.sync(() => socket.destroy());
  });

// Whether a site's host answers on a route at all: any HTTP answer to a
// HEAD of its root, through the route, within 5 seconds.  A refusal or an
// error page is an answer; only silence isn't.
const hostAnswers = (route: Route, origin: string) =>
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

// What a step waiting on a quiet host is told: since when it is quiet,
// when it is checked next, absent while a trial is out, which wakes it by
// its key, and the keys that wake it.  `answered`: the step was the host's
// trial, so the host answered a check (or its name is unknown) just before
// the step's request got no answer.
export interface QuietHold {
  readonly since: Micros;
  readonly answered?: true;
  readonly until?: Micros;
  readonly keys: ReadonlyArray<string>;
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
  // route and origin; `checked` is when it was last checked, on the clock
  // and as a stamp, `trial` the step a passed check let out, `wait` an
  // index into `QUIET_WAITS`.
  const quiet = new Map<
    string,
    { since: Micros; checked: Micros; stamp: Micros; wait: number; trial?: string | undefined }
  >();
  const quietKey = (route: Route, origin: string) => `${routeKey(route)} ${origin}`;
  const hostUpKey = (key: string) => `host-up:${key}`;
  const trialKey = (key: string) => `host-trial:${key}`;
  const quietHold = (
    key: string,
    q: {
      readonly since: Micros;
      readonly checked: Micros;
      readonly wait: number;
      readonly trial?: string | undefined;
    },
  ): QuietHold => ({
    since: q.since,
    ...(q.trial === undefined ? { until: (q.checked + QUIET_WAITS[q.wait]!) as Micros } : {}),
    keys: [hostUpKey(key), trialKey(key), ROUTE_KEY],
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
          q.stamp = -Infinity as Micros;
          return onKey(trialKey(key));
        },
        { discard: true },
      ),
    );
  const down = new Map<string, { since: Micros; checked: Micros }>();
  const upKey = (key: string) => `route-up:${key}`;
  // A proxy of the computer's (the `system` route) is named as such.
  const hold = (route: Route, d: { since: Micros; checked: Micros }): Hold => {
    const own = route._tag === "proxy" && route.computer !== true;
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
    return {
      code: route._tag === "proxy" && route.computer === true ? "system_proxy_down" : "route_down",
      params: { route: routeKind(route) },
      since: d.since,
      until: d.checked + RECHECK,
      keys: [upKey(routeKey(route)), ROUTE_KEY],
      startNow: false,
      tryNow: false,
    };
  };
  return {
    // Before a request on `route`: its hold while the route is down,
    // checked again once the last check is `RECHECK` old.
    gate: (route: Route, at: Micros): Effect.Effect<Hold | undefined> =>
      Effect.gen(function* () {
        if (route._tag === "direct") return undefined;
        const key = routeKey(route);
        // An address no request can go out on, such as the computer's with
        // none while the OS has never answered (settings.ts, `computerRoute`)
        // or one the OS gives that Arroxy can't use, is down from its first
        // request.
        if (!down.has(key) && readProxyAddress(route.url)._tag === "unusable")
          down.set(key, { since: at, checked: at });
        const d = down.get(key);
        if (d === undefined) return undefined;
        if (at >= d.checked && at < d.checked + RECHECK) return hold(route, d);
        // Marked checked first, so the requests offered meanwhile hold.
        d.checked = at;
        if (!(yield* proxyAnswers(route.url))) return hold(route, d);
        down.delete(key);
        yield* onKey(upKey(key));
        return undefined;
      }),
    // After a request on `route` failed as one that may pass: its hold if
    // the route is down, as a check made now finds it, or one made since
    // its last recheck.
    downAfter: (route: Route, at: Micros): Effect.Effect<Hold | undefined> =>
      Effect.gen(function* () {
        if (route._tag === "direct") return undefined;
        const key = routeKey(route);
        const was = down.get(key);
        if (was !== undefined && at >= was.checked && at < was.checked + RECHECK)
          return hold(route, was);
        if (yield* proxyAnswers(route.url)) return undefined;
        const d = { since: was?.since ?? at, checked: at };
        down.set(key, d);
        return hold(route, d);
      }),
    // Before a step's request to `origin` on `route`: its wait while the
    // host is quiet.  Once the wait since the last check is over, or the
    // step's Try now (`tryAt`, a stamp, read against the check's `stamp`
    // as every Try now is) is newer than that check, the first step
    // offered checks the host again, and a check that passes lets that
    // step out alone, as the host's trial, as does a direct check that
    // fails on a link host the name servers say doesn't exist; the others
    // wait on its end.  `"tried"`: the step goes as the trial because its
    // Try now came before the wait was over, so its end is that try's.  A
    // step let out that doesn't go after all ends it with `none`.
    hostGate: (
      route: Route,
      origin: string,
      at: Micros,
      stamp: Micros,
      step: string,
      tryAt?: Micros,
    ): Effect.Effect<QuietHold | "tried" | undefined> =>
      Effect.gen(function* () {
        const key = quietKey(route, origin);
        const q = quiet.get(key);
        if (q === undefined || q.trial === step) return undefined;
        if (q.trial !== undefined) return quietHold(key, q);
        // Checked while the clock ran ahead, it is due as soon as that is set
        // right; a step may read its time a moment before another's check.
        const waited = at < q.checked - QUIET_WAITS[0]! || at >= q.checked + QUIET_WAITS[q.wait]!;
        const tried = !waited && (tryAt ?? -1) > q.stamp;
        if (!waited && !tried) return quietHold(key, q);
        // Marked checked first, so the steps offered meanwhile wait.
        q.checked = at;
        q.stamp = stamp;
        // A check that fails on a name the name servers say doesn't exist
        // never passes, so the step goes out as the trial for its tool to
        // fail it as not found.
        if (
          !(yield* answers(route, origin)) &&
          !(yield* hostMissing({ link: origin, direct: route._tag === "direct" }))
        )
          return quietHold(key, q);
        q.trial = step;
        return tried ? "tried" : undefined;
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
        const q =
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
        if (was?.trial !== step) return quietHold(key, q);
        yield* onKey(trialKey(key));
        return { ...quietHold(key, q), answered: true };
      }),
  };
};
export type Routes = ReturnType<typeof makeRoutes>;

/**
 * The route each of Host's own requests goes out on, by the URL it asks, as
 * `routeTo` (settings.ts) says, with its liveness.  `to` answers none while
 * the route setting can't be read.  `gate` and `downAfter` take the URLs a
 * piece of work may ask, any of which will do, such as the feeds: they hold
 * it only while the route to every one of them is down, so a host this
 * computer sends around its proxy is asked while the proxy is down.  A
 * redirect to a host whose route is down is a request that failed, held by
 * neither: only the URLs given are known before it is asked.
 */
export const currentRoute = (
  routes: Routes,
  routeTo: (url: string) => Effect.Effect<Route, unknown>,
) => {
  const to = (url: string) => Effect.orElseSucceed(routeTo(url), () => undefined);
  const all =
    (f: (route: Route, at: Micros) => Effect.Effect<Hold | undefined>) =>
    (urls: ReadonlyArray<string>, at: Micros) =>
      Effect.gen(function* () {
        let first: Hold | undefined;
        for (const url of urls) {
          const route = yield* to(url);
          const hold = route === undefined ? undefined : yield* f(route, at);
          if (hold === undefined) return undefined;
          first ??= hold;
        }
        return first;
      });
  return { to, gate: all(routes.gate), downAfter: all(routes.downAfter) };
};
export type CurrentRoute = ReturnType<typeof currentRoute>;

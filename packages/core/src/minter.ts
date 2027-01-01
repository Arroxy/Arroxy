// Sites' site-proof minters (ARCHITECTURE.md, Engines, "The resolver inside
// Sites owns every fallback"): one warm `bgutils` minter per site and
// route, always anonymous: it makes the proof for the attempts there whose
// identity the site's rule says it serves.  A minter runs BotGuard
// once, when it starts, and lasts while the site's integrity token does,
// less a margin; past that, or once a newer `bgutils` is readied, the next
// ask starts a fresh one, so the BotGuard leak (bgutil #284) never grows
// and no minter is recycled in place.  It stops once idle, when Sites drops
// it after a bot check met an attempt that carried its proof, and with
// Sites' scope.
//
// The minter makes no request itself: it asks for each one, which this
// module makes on the route's client, with one user agent that jsdom also
// reports (`@arroxy/bgutils/protocol`).  No proof is an answer, never an
// error: an ask gets none once `DEADLINE` passes on the core's clock, and
// for `FAILED_FOR` after a minter failed or wasn't ready by the deadline,
// so a broken BotGuard costs one run, not one per ask.

import { Deferred, Effect, Exit, Layer, Option, Queue, Scope, Semaphore, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { Fetch, FromMinter, Response, ToMinter } from "@arroxy/bgutils/protocol";
import { Spawner, type ToolName, type ToolRef } from "@arroxy/engine/values";
import { SpawnScope } from "./spawner.ts";
import { type Micros, now } from "./time.ts";

const SECOND = 1_000_000;
// How long an ask waits, a first one's BotGuard run included: a home page,
// a script and one request, on a slow route.
export const DEADLINE = 30 * SECOND;
export const IDLE = 10 * 60 * SECOND;
// A fresh minter starts this long before the integrity token runs out.
export const MARGIN = 10 * 60 * SECOND;
// When the minter doesn't say, the token's life yt-dlp assumes.
const TTL = 6 * 60 * 60 * SECOND;
export const FAILED_FOR = 10 * 60 * SECOND;
// What lines of its stderr a failed minter's log keeps.
const STDERR_KEPT = 20;

// The tools a minter runs, which Sites readies for a step that may ask.
export const MINTER_TOOLS: ReadonlyArray<ToolName> = ["bgutils", "js-runtime"];
export interface MinterTools {
  readonly bgutils: ToolRef; // its one file, `minter`, the script
  readonly js: ToolRef; // the JS runtime it runs on
}

// What the minter reads as one line: its `readline` ends one at U+2028 and
// U+2029 too, which JSON leaves as they are in a page's text.
const lineOf = (m: ToMinter) =>
  JSON.stringify(m).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");

interface Warm {
  readonly id: number;
  readonly site: string;
  readonly version: string; // its `bgutils`
  readonly scope: Scope.Closeable;
  // When its integrity token runs out, or undefined: it failed or stopped.
  readonly ready: Deferred.Deferred<Micros | undefined>;
  readonly mint: (binding: string) => Effect.Effect<Option.Option<string>>;
  expires?: Micros;
  used: Micros;
  stopping: boolean; // stopped by this module, not failed
}

export interface Minters {
  // A proof for `binding` from the minter of `site` on `route` (its key),
  // started with `tools` on the challenge `home` serves when there is none,
  // its requests made on `client`, the route's; none past the deadline.
  // `minter` names the minter that answered, which `drop` takes.
  readonly proof: (a: {
    readonly site: string;
    readonly route: string;
    readonly home: string;
    readonly client: HttpClient.HttpClient;
    readonly tools: MinterTools;
    readonly binding: string;
  }) => Effect.Effect<{ readonly proof: Option.Option<string>; readonly minter?: number }>;
  // Stops that minter if it still serves `site` on `route`, so the next ask
  // runs BotGuard afresh.
  readonly drop: (site: string, route: string, minter: number) => Effect.Effect<void>;
}

export const makeMinters = Effect.fn(function* (deps: {
  readonly spawner: Layer.Layer<Spawner>;
  // Host's: keeps the minter's files on disk while it runs.
  readonly inUse: (refs: ReadonlyArray<ToolRef>) => Effect.Effect<void, never, Scope.Scope>;
  readonly refused: (url: string) => boolean;
  readonly userAgent: string;
}) {
  const parent = yield* Effect.scope;
  const warm = new Map<string, Warm>();
  const failed = new Map<string, { readonly until: Micros; readonly version: string }>();
  // Held while an ask finds or starts its minter, so one key starts one.
  const finding = Semaphore.makeUnsafe(1);
  let lastMinter = 0;

  // Closes its scope in the background: a process's grace never holds an ask.
  const stop = (key: string, w: Warm) =>
    Effect.suspend(() => {
      w.stopping = true;
      if (warm.get(key) === w) warm.delete(key);
      return Effect.asVoid(Effect.forkIn(Scope.close(w.scope, Exit.void), parent));
    });
  // Names the site, never `key`: that holds the route, a proxy's address with
  // its password, which no log may carry.
  const failedNow = (key: string, w: Warm, why: string, stderr: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      failed.set(key, { until: (yield* now) + FAILED_FOR, version: w.version });
      const by = key === `${w.site}:direct` ? "directly" : "through a proxy";
      yield* Effect.logWarning(
        `site proof minter of ${w.site}, ${by}, failed: ${why}`,
        stderr.join("\n"),
      );
      yield* stop(key, w);
    });

  const relay = (client: HttpClient.HttpClient, f: Fetch): Effect.Effect<Response> => {
    if (!/^https?:\/\//.test(f.url) || deps.refused(f.url))
      return Effect.succeed({ id: f.id, error: "refused" });
    const headers = { ...f.headers, "user-agent": deps.userAgent };
    const request = HttpClientRequest.make(f.method)(f.url).pipe(
      HttpClientRequest.setHeaders(headers),
      (r) =>
        f.body === undefined
          ? r
          : HttpClientRequest.bodyText(r, f.body, f.headers["content-type"] ?? "text/plain"),
    );
    return client.execute(request).pipe(
      Effect.flatMap((res) =>
        Effect.map(res.text, (body): Response => ({ id: f.id, status: res.status, body })),
      ),
      Effect.catch((e) => Effect.succeed({ id: f.id, error: String(e) })),
    );
  };

  const start = (
    key: string,
    site: string,
    home: string,
    client: HttpClient.HttpClient,
    tools: MinterTools,
    at: Micros,
  ) =>
    Effect.gen(function* () {
      const scope = yield* Scope.fork(parent);
      const ready = yield* Deferred.make<Micros | undefined>();
      const toMinter = yield* Queue.unbounded<string>();
      const say = (m: ToMinter) => Queue.offer(toMinter, lineOf(m));
      const asked = new Map<number, Deferred.Deferred<Option.Option<string>>>();
      const stderr: Array<string> = [];
      let lastAsk = 0;
      const mint = (binding: string) =>
        Effect.gen(function* () {
          if ((yield* Deferred.await(ready)) === undefined) return Option.none();
          const id = ++lastAsk;
          const answer = yield* Deferred.make<Option.Option<string>>();
          asked.set(id, answer);
          yield* say({ mint: { id, binding } });
          return yield* Deferred.await(answer);
        });
      const w: Warm = {
        id: ++lastMinter,
        site,
        version: tools.bgutils.version,
        scope,
        ready,
        mint,
        used: at,
        stopping: false,
      };
      warm.set(key, w);

      const heard = (line: string) =>
        Effect.gen(function* () {
          let m: FromMinter;
          try {
            m = JSON.parse(line) as FromMinter;
          } catch {
            return;
          }
          if ("fetch" in m)
            yield* Effect.forkIn(
              Effect.flatMap(relay(client, m.fetch), (response) => say({ response })),
              scope,
            );
          else if ("ready" in m) {
            const ttl = m.ready.ttl > 0 ? m.ready.ttl * SECOND : TTL;
            w.expires = (yield* now) + ttl;
            yield* Deferred.succeed(ready, w.expires);
          } else if ("failed" in m) yield* failedNow(key, w, m.failed.reason, stderr);
          else if ("proof" in m) {
            const answer = asked.get(m.proof.id);
            asked.delete(m.proof.id);
            if (answer !== undefined)
              yield* Deferred.succeed(answer, Option.fromUndefinedOr(m.proof.proof));
          }
        });

      const run = Effect.gen(function* () {
        yield* deps.inUse([tools.bgutils]);
        const p = yield* Spawner.use((s) =>
          s.spawn({
            tool: tools.js,
            file: "node",
            args: [tools.bgutils.files["minter"] ?? ""],
            cwd: tools.bgutils.dir,
            env: { ...tools.js.env, ...tools.bgutils.env },
          }),
        );
        yield* Effect.forkScoped(Stream.run(Stream.fromQueue(toMinter), p.stdin));
        yield* say({ start: { home, userAgent: deps.userAgent } });
        yield* Effect.forkScoped(Stream.runForEach(p.stdout, heard));
        yield* Effect.forkScoped(
          Stream.runForEach(p.stderr, (l) =>
            Effect.sync(() => {
              stderr.push(l);
              if (stderr.length > STDERR_KEPT) stderr.shift();
            }),
          ),
        );
        return `exited with ${yield* p.exit}`;
      }).pipe(
        Effect.scoped,
        Effect.provide(deps.spawner),
        Effect.provideService(SpawnScope, `sites:minter:${site}`),
        Effect.catch((e) => Effect.succeed(e.reason)),
        // However it ended, what waits gets none; one that ended by itself
        // before it was ready failed.
        Effect.flatMap((why) =>
          !w.stopping && !Deferred.isDoneUnsafe(ready)
            ? failedNow(key, w, why, stderr)
            : stop(key, w),
        ),
        Effect.ensuring(
          Effect.gen(function* () {
            yield* Deferred.succeed(ready, undefined);
            for (const answer of asked.values()) yield* Deferred.succeed(answer, Option.none());
            asked.clear();
          }),
        ),
      );
      yield* Effect.forkIn(run, scope);
      // Not ready by the deadline: it failed, hung on a page or a script.
      yield* Effect.forkIn(
        Effect.andThen(Effect.sleep(`${DEADLINE / 1000} millis`), () =>
          Deferred.isDoneUnsafe(ready) ? Effect.void : failedNow(key, w, "not ready", stderr),
        ),
        scope,
      );
      // Stops it once no ask came for `IDLE`, or once another took over.
      const idle: Effect.Effect<void> = Effect.gen(function* () {
        const left = w.used + IDLE - (yield* now);
        if (warm.get(key) !== w || left <= 0) return yield* stop(key, w);
        yield* Effect.sleep(`${Math.ceil(left / 1000)} millis`);
        yield* idle;
      });
      yield* Effect.forkIn(idle, parent);
      return w;
    });

  // The minter that answers an ask now, started if there is none, or none
  // while a failed one of the same `bgutils` holds the site off.
  const minterFor = (
    key: string,
    site: string,
    home: string,
    client: HttpClient.HttpClient,
    tools: MinterTools,
    at: Micros,
  ) =>
    finding.withPermits(1)(
      Effect.gen(function* () {
        const f = failed.get(key);
        // One further off than a failure holds failed while the clock ran ahead.
        const holds = f !== undefined && f.until > at && f.until <= at + FAILED_FOR;
        if (holds && f.version === tools.bgutils.version) return undefined;
        const w = warm.get(key);
        const stale =
          w !== undefined &&
          (w.version !== tools.bgutils.version ||
            (w.expires !== undefined && at >= w.expires - MARGIN));
        if (w !== undefined && !stale) return w;
        if (w !== undefined) yield* stop(key, w);
        return yield* start(key, site, home, client, tools, at);
      }),
    );

  const minters: Minters = {
    proof: ({ site, route, home, client, tools, binding }) =>
      Effect.gen(function* () {
        const at = yield* now;
        const w = yield* minterFor(`${site}:${route}`, site, home, client, tools, at);
        if (w === undefined) return { proof: Option.none() };
        w.used = at;
        const proof = yield* Effect.map(
          Effect.timeoutOption(w.mint(binding), `${DEADLINE / 1000} millis`),
          Option.flatten,
        );
        return { proof, minter: w.id };
      }),
    drop: (site, route, minter) =>
      Effect.suspend(() => {
        const key = `${site}:${route}`;
        const w = warm.get(key);
        return w?.id === minter ? stop(key, w) : Effect.void;
      }),
  };
  return minters;
});

// Host's own HTTP requests, such as the tools manifest, a tool's archive and
// Arroxy's update feed, on the route the user set for every site: one
// agent per route, following redirects, since release assets are served
// from another host, which may have another route.
//
// A host that goes silent is given up after `SILENCE`, at any point of an
// answer, and what asked goes on as after any other failure: to its next
// host, from the bytes it has.  Each request under way has a connection of
// its own, so the next try never goes out on the one that went dead.  Over
// HTTP/2, which every one of our hosts takes, all of them
// would share one connection, a dead one included, until the OS gave it up
// many minutes later.

import Undici from "@effect/platform-node/Undici";
import { Duration, Effect } from "effect";
import { diedUnder } from "./connections.ts";
import { dataFolderFiles as files } from "./files.ts";
import { type CurrentRoute, dispatcherFor, routeKey } from "./routes.ts";
import type { Route } from "./settings.ts";

export type Agents = ReturnType<typeof makeAgents>;

/** Why a request got no answer; `answered`: something did answer, if only to refuse. */
export interface RequestFailure {
  readonly reason: string;
  readonly answered: boolean;
}

// A request's error that says nothing answered: the name didn't resolve,
// the network or host can't be reached, nothing listens, or the connection
// timed out.  Any other, such as a certificate a proxy swapped, is no sign
// of being offline.
const NO_ANSWER =
  /\b(ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EADDRNOTAVAIL|ECONNREFUSED|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b|ConnectTimeoutError/;
// An error in words, with its code.  One for several addresses tried in turn
// (`AggregateError`) says how each failed: its own words say nothing, and those
// undici gives it where one ran out of time name a limit that didn't.
const reasonOf = (e: unknown) => {
  const { code, cause } = (e ?? {}) as { readonly code?: unknown; readonly cause?: unknown };
  const each = [e, cause].find((x) => x instanceof AggregateError)?.errors;
  if (each !== undefined) return each.map((x) => (x as Error).message).join("; ");
  const text = String(e);
  return typeof code === "string" && !text.includes(code) ? `${text} (${code})` : text;
};
/** Whether a request undici failed with `e` got no answer from anything. */
export const unanswered = (e: unknown) => diedUnder(e) || NO_ANSWER.test(reasonOf(e));

/**
 * How long a host may send nothing, while asked for an answer or for more
 * of one, before the request fails.  A lost packet is sent again after
 * waits that double, so on a poor line half a dozen losses in a row are some
 * 25 s of silence: only a line that lost them all is given up, and then the
 * bytes held are kept.  A slow line isn't silent: encrypted bytes come up to
 * 16 KB at a time, which takes 30 s only below some 550 bytes a second.
 */
export const SILENCE = Duration.seconds(30);
const orSilent = <A, E>(
  e: Effect.Effect<A, E>,
  answered: boolean,
): Effect.Effect<A, E | RequestFailure> =>
  Effect.timeoutOrElse(e, {
    duration: SILENCE,
    orElse: () =>
      Effect.fail<RequestFailure>({
        reason: `no byte for ${Duration.toSeconds(SILENCE)} s`,
        answered,
      }),
  });

/**
 * What a host answered, for its caller to end with `each` or `drop`: one left
 * as it is holds its connection until the host or the agents close it.
 */
export interface Answer {
  readonly status: number;
  /** A header's value, by its lower-case name; none for one sent twice. */
  readonly header: (name: string) => string | undefined;
  /**
   * Gives `take` the body's chunks in order, each once it is done with the
   * one before, and fails as `take` does, or when the body is cut short or
   * silent for `SILENCE`; the time `take` takes is no silence.
   */
  readonly each: <E>(
    take: (chunk: Buffer) => Effect.Effect<void, E>,
  ) => Effect.Effect<void, E | RequestFailure>;
  /** Leaves the body unread. */
  readonly drop: Effect.Effect<void>;
}
const answerOf = (res: Undici.Dispatcher.ResponseData): Answer => {
  const body = res.body;
  // One given up before anything reads it has no one else to hear its error.
  body.on("error", () => {});
  return {
    status: res.statusCode,
    header: (name) => {
      const v = res.headers[name];
      return typeof v === "string" ? v : undefined;
    },
    each: (take) =>
      Effect.gen(function* () {
        const chunks = (body as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
        for (;;) {
          const next = yield* orSilent(
            Effect.tryPromise({
              try: () => chunks.next(),
              catch: (e): RequestFailure => ({ reason: String(e), answered: true }),
            }),
            true,
          );
          if (next.done === true) return;
          yield* take(next.value);
        }
      }).pipe(Effect.ensuring(Effect.sync(() => void body.destroy()))),
    // A short rest is read, which keeps the connection for the next request.
    drop: orSilent(
      Effect.promise((signal) => body.dump({ limit: 128 * 1024, signal }).catch(() => undefined)),
      true,
    ).pipe(Effect.ignore),
  };
};

// The most redirects one request follows; the answer to the last is the
// request's, whatever it is.
const REDIRECTS = 5;
const REDIRECTED: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * A pool of agents, one per route, until `close`.  `request` is a GET whose
 * every hop, a redirect's too, goes out on the route `to` gives its URL, and
 * fails while `to` gives none, or as unanswered when a hop gets no answer
 * within `SILENCE`.  A redirect from https to anything else fails it too: an
 * update feed has no signature, so whoever carries plain http could write
 * one.  Its headers go to every host a redirect
 * leads to, so they never carry a credential.
 */
export const makeAgents = (to: CurrentRoute["to"]) => {
  const agents = new Map<string, Undici.Dispatcher>();
  const agentFor = (route: Route) => {
    const key = routeKey(route);
    let a = agents.get(key);
    if (a === undefined) {
      a = dispatcherFor(route, {}, true);
      agents.set(key, a);
    }
    return a;
  };
  const ask = (route: Route, url: string, headers: Record<string, string>) =>
    Effect.tryPromise({
      try: (signal) => Undici.request(url, { dispatcher: agentFor(route), signal, headers }),
      catch: (e): RequestFailure => ({ reason: reasonOf(e), answered: !unanswered(e) }),
    });
  return {
    request: (url: string, headers: Record<string, string> = {}) =>
      Effect.gen(function* () {
        let at = url;
        for (let hops = 0; ; hops++) {
          const asked = Effect.flatMap(to(at), (route) =>
            route === undefined
              ? Effect.fail<RequestFailure>({ reason: "no route", answered: false })
              : ask(route, at, headers),
          );
          const res = answerOf(yield* orSilent(asked, false));
          const next = res.header("location");
          if (
            !REDIRECTED.has(res.status) ||
            next === undefined ||
            next === "" ||
            hops === REDIRECTS
          )
            return res;
          yield* res.drop;
          if (!URL.canParse(next, at))
            return yield* Effect.fail<RequestFailure>({
              reason: `a redirect to no address: ${next}`,
              answered: true,
            });
          const there = new URL(next, at);
          if (at.startsWith("https:") && there.protocol !== "https:")
            return yield* Effect.fail<RequestFailure>({
              reason: `a redirect off https: ${there.href}`,
              answered: true,
            });
          at = there.href;
        }
      }),
    close: Effect.promise(async () => {
      const all = [...agents.values()];
      agents.clear();
      await Promise.all(all.map((a) => a.destroy()));
    }),
  };
};

/**
 * The body of a 200 answer, at most `limit` bytes; any other answer, or a
 * longer body, fails with why.
 */
export const readBody = (res: Answer, limit: number): Effect.Effect<Uint8Array, string> =>
  Effect.gen(function* () {
    if (res.status !== 200) {
      yield* res.drop;
      return yield* Effect.fail(`HTTP ${res.status}`);
    }
    const chunks: Array<Buffer> = [];
    let size = 0;
    yield* res
      .each((c) => {
        size += c.length;
        if (size > limit) return Effect.fail({ reason: "too big" });
        chunks.push(c);
        return Effect.void;
      })
      .pipe(Effect.mapError((f) => f.reason));
    return new Uint8Array(Buffer.concat(chunks));
  });

/** A file Host downloads whole, as a release lists it. */
export interface Wanted {
  readonly url: string;
  readonly size: number;
  // SHA-512 in base64, as an update feed lists it.
  readonly sha512: string;
}

/**
 * Why a fetch didn't end in the file: the network, the disk it is written to,
 * such as a full one, or bytes that don't match.
 */
export type FetchFailure =
  | { readonly _tag: "network"; readonly reason: string }
  | { readonly _tag: "disk"; readonly reason: string }
  | { readonly _tag: "check"; readonly reason: string };

// The whole file's size, where an answer states it: a range's total
// (`bytes 0-9/100`, `bytes */100`), or a whole answer's length.
const sizeOf = (res: Answer): number | undefined => {
  const total = /\/(\d+)$/.exec(res.header("content-range") ?? "");
  if (total !== null) return Number(total[1]);
  const length = res.header("content-length");
  return res.status === 200 && length !== undefined && /^\d+$/.test(length)
    ? Number(length)
    : undefined;
};

/**
 * Downloads `wanted` into `partial`, going on from the bytes a cut-short
 * fetch left there, and checks its size and hash; on success `partial`
 * holds the whole file, which the caller renames.  A file that doesn't
 * match is deleted, so the next try starts over.  `get` asks for a URL with
 * headers on the route; `progress` hears the bytes held.
 */
export const fetchFile = (
  get: (url: string, headers: Record<string, string>) => Effect.Effect<Answer, string>,
  wanted: Wanted,
  partial: string,
  on: {
    readonly progress: (have: number) => Effect.Effect<void>;
  },
): Effect.Effect<void, FetchFailure> =>
  Effect.gen(function* () {
    const disk = <A>(e: Effect.Effect<A, unknown>) =>
      Effect.mapError(e, (x): FetchFailure => ({ _tag: "disk", reason: String(x) }));
    const net = <A>(e: Effect.Effect<A, string>) =>
      Effect.mapError(e, (reason): FetchFailure => ({ _tag: "network", reason }));
    let have = (yield* Effect.orElseSucceed(files.stat(partial), () => undefined))?.size ?? 0;
    if (have > wanted.size) {
      yield* disk(files.remove(partial));
      have = 0;
    }
    if (have < wanted.size)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const open = (append: boolean) =>
            Effect.acquireRelease(disk(files.writer(partial, append)), (w) => w.close);
          let out = yield* open(have > 0);
          const res = yield* net(get(wanted.url, have > 0 ? { range: `bytes=${have}-` } : {}));
          // A file the server says is of another size is another file, such
          // as a release published since under the same name: it fails the
          // check now, not as a transfer cut short.
          const size = sizeOf(res);
          if (size !== undefined && size !== wanted.size) {
            yield* res.drop;
            yield* disk(files.remove(partial));
            return yield* Effect.fail<FetchFailure>({ _tag: "check", reason: `size ${size}` });
          }
          const range = /^bytes (\d+)-/.exec(res.header("content-range") ?? "");
          if (res.status === 200 && have > 0) {
            have = 0;
            out = yield* open(false);
          } else if (
            res.status !== 200 &&
            (res.status !== 206 || range === null || Number(range[1]) !== have)
          ) {
            yield* res.drop;
            if (res.status === 416) yield* disk(files.remove(partial));
            return yield* Effect.fail<FetchFailure>({
              _tag: "network",
              reason: `HTTP ${res.status}`,
            });
          }
          yield* on.progress(have);
          yield* res
            .each((chunk) =>
              Effect.gen(function* () {
                if (have + chunk.length > wanted.size)
                  return yield* Effect.fail<FetchFailure>({ _tag: "check", reason: "too long" });
                // A write can't be called back: one under way ends before
                // the file is closed.
                yield* Effect.uninterruptible(disk(out.write(chunk)));
                have += chunk.length;
                yield* on.progress(have);
              }),
            )
            .pipe(
              Effect.mapError((f): FetchFailure =>
                "_tag" in f ? f : { _tag: "network", reason: f.reason },
              ),
            );
        }),
      );
    if (have !== wanted.size)
      return yield* Effect.fail<FetchFailure>({ _tag: "network", reason: "cut short" });
    if ((yield* disk(files.hash(partial, "sha512"))) !== wanted.sha512) {
      yield* disk(files.remove(partial));
      return yield* Effect.fail<FetchFailure>({ _tag: "check", reason: "sha512" });
    }
  });

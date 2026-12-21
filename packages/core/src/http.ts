// Host's own HTTP requests, such as the tools manifest, a tool's archive and
// Arroxy's update feed, on the route the user set for every site: one
// agent per route, following redirects, since release assets are served
// from another host.

import Undici from "@effect/platform-node/Undici";
import { Effect, Stream } from "effect";
import { dataFolderFiles as files } from "./files.ts";
import { dispatcherFor, routeKey } from "./routes.ts";
import type { Route } from "./settings.ts";

export type Agents = ReturnType<typeof makeAgents>;

/** A pool of agents, one per route, until `close`. */
export const makeAgents = () => {
  const agents = new Map<string, Undici.Dispatcher>();
  const agentFor = (route: Route) => {
    const key = routeKey(route);
    let a = agents.get(key);
    if (a === undefined) {
      a = dispatcherFor(route).compose(Undici.interceptors.redirect({ maxRedirections: 5 }));
      agents.set(key, a);
    }
    return a;
  };
  return {
    request: (route: Route, url: string, headers: Record<string, string> = {}) =>
      Effect.tryPromise({
        try: (signal) => Undici.request(url, { dispatcher: agentFor(route), signal, headers }),
        // With its code, which an error for several addresses tried in
        // turn (`AggregateError`) carries only there.
        catch: (e) => {
          const code = (e as { readonly code?: unknown } | null)?.code;
          const text = String(e);
          return typeof code === "string" && !text.includes(code) ? `${text} (${code})` : text;
        },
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
export const readBody = (
  res: Undici.Dispatcher.ResponseData,
  limit: number,
): Effect.Effect<Uint8Array, string> =>
  Effect.gen(function* () {
    if (res.statusCode !== 200) {
      yield* Effect.promise(() => res.body.dump());
      return yield* Effect.fail(`HTTP ${res.statusCode}`);
    }
    const chunks: Array<Buffer> = [];
    let size = 0;
    yield* Effect.tryPromise({
      try: async () => {
        for await (const c of res.body as AsyncIterable<Buffer>) {
          size += c.length;
          if (size > limit) throw new Error("too big");
          chunks.push(c);
        }
      },
      catch: (e) => String(e),
    });
    return new Uint8Array(Buffer.concat(chunks));
  });

/** A file Host downloads whole, as a release lists it. */
export interface Wanted {
  readonly url: string;
  readonly size: number;
  // SHA-512 in base64, as an update feed lists it.
  readonly sha512: string;
}

/** Why a fetch didn't end in the file: the network, or bytes that don't match. */
export type FetchFailure =
  | { readonly _tag: "network"; readonly reason: string }
  | { readonly _tag: "check"; readonly reason: string };

// The whole file's size, where an answer states it: a range's total
// (`bytes 0-9/100`, `bytes */100`), or a whole answer's length.
const sizeOf = (res: Undici.Dispatcher.ResponseData): number | undefined => {
  const total = /\/(\d+)$/.exec(String(res.headers["content-range"] ?? ""));
  if (total !== null) return Number(total[1]);
  const length = res.headers["content-length"];
  return res.statusCode === 200 && typeof length === "string" && /^\d+$/.test(length)
    ? Number(length)
    : undefined;
};

/**
 * Downloads `wanted` into `partial`, going on from the bytes a cut-short
 * fetch left there, and checks its size and hash; on success `partial`
 * holds the whole file, which the caller renames.  A file that doesn't
 * match is deleted, so the next try starts over.  `get` asks for a URL with
 * headers on the route; `progress` hears the bytes held, `limit` waits out
 * the speed limit for a chunk.
 */
export const fetchFile = (
  get: (
    url: string,
    headers: Record<string, string>,
  ) => Effect.Effect<Undici.Dispatcher.ResponseData, string>,
  wanted: Wanted,
  partial: string,
  on: {
    readonly progress: (have: number) => Effect.Effect<void>;
    readonly limit?: ((bytes: number) => Effect.Effect<void>) | undefined;
  },
): Effect.Effect<void, FetchFailure> =>
  Effect.gen(function* () {
    const disk = <A>(e: Effect.Effect<A, unknown>) =>
      Effect.mapError(e, (x): FetchFailure => ({ _tag: "network", reason: String(x) }));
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
            yield* Effect.promise(() => res.body.dump());
            yield* disk(files.remove(partial));
            return yield* Effect.fail<FetchFailure>({ _tag: "check", reason: `size ${size}` });
          }
          const range = /^bytes (\d+)-/.exec(String(res.headers["content-range"] ?? ""));
          if (res.statusCode === 200 && have > 0) {
            have = 0;
            out = yield* open(false);
          } else if (
            res.statusCode !== 200 &&
            (res.statusCode !== 206 || range === null || Number(range[1]) !== have)
          ) {
            yield* Effect.promise(() => res.body.dump());
            if (res.statusCode === 416) yield* disk(files.remove(partial));
            return yield* Effect.fail<FetchFailure>({
              _tag: "network",
              reason: `HTTP ${res.statusCode}`,
            });
          }
          yield* on.progress(have);
          yield* Stream.fromAsyncIterable(res.body as AsyncIterable<Buffer>, (e): FetchFailure => ({
            _tag: "network",
            reason: String(e),
          })).pipe(
            Stream.runForEach((chunk) =>
              Effect.gen(function* () {
                if (have + chunk.length > wanted.size)
                  return yield* Effect.fail<FetchFailure>({ _tag: "check", reason: "too long" });
                if (on.limit !== undefined) yield* on.limit(chunk.length);
                // A write can't be called back: one under way ends before
                // the file is closed.
                yield* Effect.uninterruptible(disk(out.write(chunk)));
                have += chunk.length;
                yield* on.progress(have);
              }),
            ),
            Effect.ensuring(Effect.sync(() => res.body.destroy())),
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

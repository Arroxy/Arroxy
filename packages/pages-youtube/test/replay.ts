// Replays a captured fixture (test/captured/<name>.json.gz) as the library's
// `fetch`: the answer recorded for the request's path and body, with its
// status, and an error for a request the capture doesn't hold.

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { Effect } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

export interface Captured {
  readonly captured: { readonly source: string; readonly date: string; readonly command: string };
  readonly address: string;
  /** A capture of a video's comments: their order. */
  readonly comments?: "top" | "newest";
  /** A capture of the search box's suggestions: the words typed. */
  readonly words?: string;
  readonly exchanges: ReadonlyArray<{
    readonly path: string;
    readonly request: unknown;
    readonly status: number;
    readonly response: unknown;
  }>;
}

export const load = (name: string): Captured =>
  JSON.parse(
    zlib
      .gunzipSync(fs.readFileSync(path.join(import.meta.dirname, "captured", `${name}.json.gz`)))
      .toString("utf8"),
  );

const DROP = new Set(["responseContext", "trackingParams", "clickTrackingParams", "visitorData"]);
const scrub = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(scrub);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v).flatMap(([k, x]) => (DROP.has(k) ? [] : [[k, scrub(x)]])),
  );
};

// An answer the capture kept as text, such as the suggestions' script, goes back as it came.
const bodyOf = (response: unknown) =>
  typeof response === "string" ? response : JSON.stringify(response);

/** The fetch that answers from `fixture`; `seen` collects each request's path. */
export const replay =
  (fixture: Captured, seen: Array<string> = []): typeof fetch =>
  async (input, init) => {
    const req = new Request(input as never, init);
    const url = new URL(req.url);
    const path = url.pathname.replace("/youtubei/v1", "");
    const body =
      req.method === "POST"
        ? ((await req.clone().json()) as { context?: unknown })
        : Object.fromEntries(url.searchParams);
    const { context: _context, ...request } = body;
    const want = JSON.stringify(scrub(request));
    seen.push(path);
    const hit = fixture.exchanges.find(
      (x) => x.path === path && JSON.stringify(x.request) === want,
    );
    if (hit === undefined) throw new Error(`no capture for ${path} ${want}`);
    return new Response(bodyOf(hit.response), { status: hit.status });
  };

/** What a fake route saw of one request. */
export interface Sent {
  readonly origin: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The language it asks its answer in. */
  readonly language?: string | undefined;
}

/**
 * A route's client that answers from `fixture` (or `answer`, which may
 * change an answer first), as the route does for the reader.
 */
export const fixtureHttp = (
  fixture: Captured,
  options: {
    readonly sent?: Array<Sent>;
    readonly answer?: (
      path: string,
      response: unknown,
      status: number,
      language: string | undefined,
    ) => Response | undefined;
  } = {},
): HttpClient.HttpClient =>
  HttpClient.make((request) =>
    Effect.gen(function* () {
      const url = new URL(request.url);
      const path = url.pathname.replace("/youtubei/v1", "");
      const raw =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "{}";
      const { context, ...rest } = (
        request.method === "GET" ? Object.fromEntries(url.searchParams) : JSON.parse(raw)
      ) as { context?: { client?: { hl?: string } } };
      const language = context?.client?.hl;
      options.sent?.push({ origin: url.origin, path, headers: { ...request.headers }, language });
      const want = JSON.stringify(scrub(rest));
      const hit = fixture.exchanges.find(
        (x) => x.path === path && JSON.stringify(x.request) === want,
      );
      if (hit === undefined)
        return yield* Effect.die(new Error(`no capture for ${path} ${want.slice(0, 120)}`));
      const own = options.answer?.(path, hit.response, hit.status, language);
      return HttpClientResponse.fromWeb(
        request,
        own ?? new Response(bodyOf(hit.response), { status: hit.status }),
      );
    }),
  );

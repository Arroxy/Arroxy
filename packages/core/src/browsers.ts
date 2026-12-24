// What a browser sends, for the core's own requests to a site, which must
// look like that one browser's and carry nothing that marks Arroxy: the
// headers, their order and their values, as a real browser of the family
// was recorded sending them (test/captured/firefox-requests.json), and the
// cookies its answers set, kept for the browser's life.  This changes with
// browser releases, not with any site's rules, so Sites says only which
// request it makes, where, and as whom.  Only Firefox's shape is here: a
// sign-in whose user agent names a Chromium browser, as Explore's does,
// goes with that user agent in Firefox's shape.
//
// Marks nothing here can remove: undici speaks HTTP/1.1 over Node's TLS
// and puts `Host` and `Connection` first, which no browser does on a site
// that speaks HTTP/2; and Effect's headers lowercase their names, so on
// HTTP/1.1 they go out as `user-agent` where Firefox writes `User-Agent`.
// With `host` and `connection` first, an HTTP/1.1 client is told apart
// already.

import * as zlib from "node:zlib";
import { Duration, Effect, Stream } from "effect";
import {
  type HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import { cookieHeader, type Cookie, type Credential } from "./signins.ts";
import { now, type Micros } from "./time.ts";

// The capture's Firefox and the day it was released, which the user agent
// counts from: move both, and browsers.test.ts's user agent test, when the
// capture is redone.
const CAPTURED_VERSION = 159;
const CAPTURED_RELEASE: Micros = Date.UTC(2026, 9, 27) * 1000;
const DAY: Micros = 86_400_000_000;
// Firefox on Windows at the version current on `at`, since a site may
// refuse a client that names none or an old one: one more each 28 days
// after the capture's.  Releases come every two weeks since Firefox 155,
// as an experiment, so this stays at or behind the real release, never
// ahead of it, which a site could flag.
const firefox = (at: Micros) => {
  const v = CAPTURED_VERSION + Math.max(0, Math.floor((at - CAPTURED_RELEASE) / (28 * DAY)));
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
};

/**
 * The request a browser makes: `navigation`, a link opened from the
 * address bar, and each redirect it follows; `image`, a picture shown on
 * `page`, as a thumbnail on the site's own page.
 */
export type Ask =
  | { readonly _tag: "navigation" }
  | { readonly _tag: "image"; readonly page: string };

/**
 * One browser, for one attempt, one sign-in check or one thumbnail: each
 * `get` goes out on its client with what Firefox sends for `ask`, as its
 * sign-in where it has one, with that sign-in's user agent, else today's
 * Firefox.  It sends the sign-in's cookies and those its earlier answers
 * set that go with the URL, kept as a browser keeps them (RFC 6265, 5.3):
 * a set cookie replaces the one of its name, domain and path, and one
 * already expired deletes it.  `SameSite` isn't kept, so a cookie one
 * answer sets goes with every later request it matches.  The answer's body may come in any encoding
 * the request names, so read it with `decodedBody` or `decodedText`.
 */
export interface Browser {
  readonly get: (
    url: string,
    ask: Ask,
  ) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>;
}
export const makeBrowser = (client: HttpClient.HttpClient, as: Credential | undefined): Browser => {
  let jar: ReadonlyArray<Cookie> = as?.cookies ?? [];
  return {
    get: (url, ask) =>
      Effect.gen(function* () {
        const at = yield* now;
        const live = jar.filter((c) => c.expires === undefined || c.expires * 1_000_000 > at);
        const res = yield* client.execute(browserGet(url, ask, live, as?.userAgent, at));
        jar = kept(jar, Object.values(res.cookies.cookies), new URL(url), at);
        return res;
      }),
  };
};

// `jar` with the cookies an answer from `u` set at `at`.
const kept = (
  jar: ReadonlyArray<Cookie>,
  set: ReadonlyArray<SetCookie>,
  u: URL,
  at: Micros,
): ReadonlyArray<Cookie> => {
  let next = jar;
  const host = u.hostname.toLowerCase();
  for (const s of set) {
    const o = s.options;
    const domain = o?.domain?.toLowerCase();
    // A domain the host doesn't fall under is another site's; one of a
    // single label, or set by an address, is a whole suffix's, which no
    // browser keeps; a Secure one set where the page isn't secure is
    // refused (RFC 6265bis, 5.6).
    if (
      domain !== undefined &&
      ((host !== domain && !host.endsWith(`.${domain}`)) ||
        !domain.includes(".") ||
        /^[\d.]+$|^\[/.test(host))
    )
      continue;
    if (o?.secure === true && !trustworthy(u)) continue;
    const cookie: Cookie = {
      name: s.name,
      value: s.valueEncoded,
      domain: domain === undefined ? host : `.${domain}`,
      path: o?.path ?? directoryOf(u.pathname),
      ...(o?.secure === true ? { secure: true } : {}),
    };
    const until =
      o?.maxAge !== undefined
        ? at / 1_000_000 + Duration.toSeconds(o.maxAge)
        : o?.expires !== undefined
          ? o.expires.getTime() / 1000
          : undefined;
    const same = (c: Cookie) =>
      c.name === cookie.name &&
      c.domain.toLowerCase() === cookie.domain &&
      (c.path === "" ? "/" : c.path) === cookie.path;
    if (until !== undefined && until * 1_000_000 <= at) {
      next = next.filter((c) => !same(c));
      continue;
    }
    const full = until === undefined ? cookie : { ...cookie, expires: Math.floor(until) };
    // In the old one's place, which keeps its creation's order.
    next = next.some(same) ? next.map((c) => (same(c) ? full : c)) : [...next, full];
  }
  return next;
};
type SetCookie = HttpClientResponse.HttpClientResponse["cookies"]["cookies"][string];
// RFC 6265's default path: the request path up to its last `/`.
const directoryOf = (path: string) => {
  const last = path.lastIndexOf("/");
  return last <= 0 ? "/" : path.slice(0, last);
};

/**
 * A GET of `url` with what Firefox sends for `ask`, in its order: those of
 * `cookies` that go with `url`, where Firefox puts them, and `userAgent`,
 * else Firefox's on `at`.  Only a potentially trustworthy URL (https, or
 * loopback) gets Fetch Metadata and Brotli and Zstandard, as Firefox sends
 * them.  A `Browser` makes these; tests compare them with the capture.
 */
export const browserGet = (
  url: string,
  ask: Ask,
  cookies: ReadonlyArray<Cookie>,
  userAgent: string | undefined,
  at: Micros,
): HttpClientRequest.HttpClientRequest => {
  const u = new URL(url);
  const secure = trustworthy(u);
  const cookie = cookieHeader(cookies, u);
  const leading: Headers = [
    ["user-agent", userAgent ?? firefox(at)],
    ["accept", ask._tag === "navigation" ? NAVIGATION_ACCEPT : IMAGE_ACCEPT],
    ["accept-language", "en-US,en;q=0.9"],
    ["accept-encoding", secure ? "gzip, deflate, br, zstd" : "gzip, deflate"],
  ];
  const withCookie: Headers = cookie === "" ? [] : [["cookie", cookie]];
  const tail: Headers =
    ask._tag === "navigation"
      ? [
          // Where Firefox's own `Connection` sits, as captured.
          ...withCookie,
          ["upgrade-insecure-requests", "1"],
          ...(secure
            ? ([
                ["sec-fetch-dest", "document"],
                ["sec-fetch-mode", "navigate"],
                ["sec-fetch-site", "none"],
                ["sec-fetch-user", "?1"],
              ] as const)
            : []),
          ["priority", "u=0, i"],
        ]
      : imageTail(u, new URL(ask.page), secure, withCookie);
  return HttpClientRequest.get(url).pipe(
    HttpClientRequest.setHeaders(Object.fromEntries([...leading, ...tail])),
  );
};
type Headers = ReadonlyArray<readonly [string, string]>;
const NAVIGATION_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const IMAGE_ACCEPT =
  "image/avif,image/jxl,image/webp,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5";
const imageTail = (u: URL, page: URL, secure: boolean, withCookie: Headers): Headers => {
  const site = fetchSite(page, u);
  const referer = refererOf(page, u);
  return [
    ...(secure && site === "cross-site" ? [["sec-fetch-storage-access", "none"] as const] : []),
    // Not captured: where Firefox's `Connection` sits.
    ...withCookie,
    ...(referer === undefined ? [] : [["referer", referer] as const]),
    ...(secure
      ? ([
          ["sec-fetch-dest", "image"],
          ["sec-fetch-mode", "no-cors"],
          ["sec-fetch-site", site],
        ] as const)
      : []),
    ["priority", "u=4, i"],
  ];
};

// Secure Contexts' potentially trustworthy URL: https, or a loopback host.
const trustworthy = (u: URL) =>
  u.protocol === "https:" ||
  u.hostname === "localhost" ||
  u.hostname.endsWith(".localhost") ||
  /^127\.\d+\.\d+\.\d+$/.test(u.hostname) ||
  u.hostname === "[::1]";

// Fetch Metadata's `Sec-Fetch-Site` of a request from `page` to `u`.
const fetchSite = (page: URL, u: URL) =>
  page.origin === u.origin
    ? "same-origin"
    : page.protocol === u.protocol && siteOf(page.hostname) === siteOf(u.hostname)
      ? "same-site"
      : "cross-site";

// A host's registrable domain, near enough with no public suffix list: an
// address is its own, and a name its last two labels, or three under a
// country's second level (`bbc.co.uk`).  It errs both ways: under a suffix
// it misses, as `github.io`, `a.github.io` and `b.github.io` read as one
// site; under a country's second level it doesn't list, two hosts of one
// site read as two.
const siteOf = (host: string) => {
  if (host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host)) return host;
  const labels = host.split(".");
  const n =
    labels.length > 2 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-n).join(".");
};
const SECOND_LEVEL = new Set(["ac", "co", "com", "edu", "gov", "ne", "net", "or", "org"]);

// The `Referer` under the default policy, strict-origin-when-cross-origin:
// the page's whole link on its own origin, its origin on another, nothing
// from https to http.
const refererOf = (page: URL, u: URL) => {
  if (page.protocol === "https:" && u.protocol !== "https:") return undefined;
  if (page.origin !== u.origin) return `${page.origin}/`;
  const whole = new URL(page.href);
  whole.hash = "";
  whole.username = "";
  whole.password = "";
  return whole.href;
};

/**
 * An answer's body as the site meant it, its `Content-Encoding` undone, at
 * most `cap` bytes both as sent and once decoded: `over` past it, so a
 * small bomb opens no further; `encoding` for one Firefox doesn't name or
 * that doesn't decode.  Fails as the stream fails.
 */
export const decodedBody = (res: HttpClientResponse.HttpClientResponse, cap: number) =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    const read = yield* Effect.result(
      Stream.runForEach(res.stream, (c) => {
        size += c.length;
        if (size > cap) return Effect.fail("over" as const);
        chunks.push(c);
        return Effect.void;
      }),
    );
    if (read._tag === "Failure") {
      if (read.failure === "over") return { _tag: "over" } as const;
      return yield* Effect.fail(read.failure);
    }
    let bytes: Uint8Array = Buffer.concat(chunks);
    const encodings = (res.headers["content-encoding"] ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e !== "" && e !== "identity");
    for (const encoding of encodings.reverse()) {
      const decode = DECODERS[encoding];
      if (decode === undefined) return { _tag: "encoding", encoding } as const;
      try {
        bytes = decode(bytes, { maxOutputLength: cap });
      } catch (e) {
        if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE")
          return { _tag: "over" } as const;
        return { _tag: "encoding", encoding } as const;
      }
    }
    return { _tag: "body", bytes } as const;
  });
const DECODERS: {
  readonly [encoding: string]: (b: Uint8Array, o: { maxOutputLength: number }) => Uint8Array;
} = {
  gzip: zlib.gunzipSync,
  "x-gzip": zlib.gunzipSync,
  // As Firefox, a zlib stream or a raw one, which some servers send.
  deflate: (b, o) => {
    try {
      return zlib.inflateSync(b, o);
    } catch (e) {
      if ((e as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw e;
      return zlib.inflateRawSync(b, o);
    }
  },
  br: zlib.brotliDecompressSync,
  zstd: zlib.zstdDecompressSync,
};

/**
 * An answer's body as text, read as `decodedBody` reads it: `undefined`
 * where it gives no body.
 */
export const decodedText = (res: HttpClientResponse.HttpClientResponse, cap: number) =>
  Effect.map(decodedBody(res, cap), (body) =>
    body._tag === "body" ? new TextDecoder().decode(body.bytes) : undefined,
  );

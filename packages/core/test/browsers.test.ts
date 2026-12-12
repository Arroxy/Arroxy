import * as zlib from "node:zlib";
import { expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { browserGet, decodedBody, makeBrowser } from "../src/browsers.ts";
import type { Cookie, Credential } from "../src/signins.ts";
import captured from "./captured/firefox-requests.json" with { type: "json" };

// What Firefox sent, as the capture recorded it, but the headers the
// connection adds (`Host`, `Connection`) and the user agent, whose platform
// and version are the capture machine's and day's.
const sent = (raw: ReadonlyArray<string>) => {
  const pairs: Array<readonly [string, string]> = [];
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i]!.toLowerCase();
    if (name !== "host" && name !== "connection" && name !== "user-agent")
      pairs.push([name, raw[i + 1]!]);
  }
  return pairs;
};
const asked = (request: HttpClientRequest.HttpClientRequest) =>
  Object.entries(request.headers).filter(([name]) => name !== "user-agent");
const at = Date.parse(captured.captured) * 1000;

// A client whose answers `answer` makes, keeping each request it was sent,
// with no tracing headers, as Sites' clients send none.
const answering = (answer: (url: URL) => Response) => {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const client = HttpClient.transform(
    HttpClient.make((request, url) => {
      requests.push(request);
      return Effect.succeed(HttpClientResponse.fromWeb(request, answer(url)));
    }),
    (e) => Effect.provideService(e, HttpClient.TracerPropagationEnabled, false),
  );
  return { requests, client };
};
const setting = (status: number, setCookies: ReadonlyArray<string>, location?: string) =>
  new Response(null, {
    status,
    headers: [
      ...setCookies.map((v): [string, string] => ["set-cookie", v]),
      ...(location === undefined ? [] : [["location", location] as [string, string]]),
    ],
  });

it.each([
  "imageCrossSite",
  "imageSameOrigin",
  "imageCrossSiteFromInsecure",
  "imageSameOriginInsecure",
] as const)("a picture shown on a page asks what Firefox asks for it, in its order: %s", (key) => {
  const c = captured.requests[key];
  const request = browserGet(c.url, { _tag: "image", page: c.page }, [], undefined, at);
  expect(request.url).toBe(c.url);
  expect(asked(request)).toEqual(sent(c.rawHeaders));
  expect(request.headers["user-agent"]).toMatch(
    /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64; rv:(\d+)\.0\) Gecko\/20100101 Firefox\/\1\.0$/,
  );
});

// A redirect of a link opened from the address bar is the same navigation:
// Firefox asks for it as it asked for the link.
it.each(["navigation", "navigationAfterCrossSiteRedirect", "navigationInsecure"] as const)(
  "a link opened from the address bar asks what Firefox asks for it, in its order: %s",
  (key) => {
    const c = captured.requests[key];
    const request = browserGet(c.url, { _tag: "navigation" }, [], undefined, at);
    expect(asked(request)).toEqual(sent(c.rawHeaders));
    expect(request.headers["user-agent"]).toMatch(/ Firefox\/\d+\.0$/);
  },
);

// The user agent stays at or behind the real Firefox: on the capture's day
// it names the capture's version, and one more 28 days after that
// version's release (2026-10-27); on Windows, whatever the capture's
// platform.
it("the user agent names Firefox on Windows at the capture's version on its day, and one more 28 days after its release", () => {
  const major = captured.version.split(".")[0]!;
  const agentOn = (us: number) =>
    browserGet("https://example.org/", { _tag: "navigation" }, [], undefined, us).headers[
      "user-agent"
    ];
  expect(agentOn(at)).toBe(
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${major}.0) Gecko/20100101 Firefox/${major}.0`,
  );
  const later = (Date.UTC(2026, 9, 27) + 28 * 86_400_000) * 1000;
  expect(agentOn(later)).toBe(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:160.0) Gecko/20100101 Firefox/160.0",
  );
});

// A sign-in's cookies go where Firefox puts its own, with the user agent
// they came with, whichever browser that names; one for another host or
// path stays out.
it.effect(
  "a link opened signed in carries the sign-in's cookies where Firefox puts them, and its user agent",
  () =>
    Effect.gen(function* () {
      const c = captured.requests.navigationWithCookie;
      const credential: Credential = {
        site: "example.org",
        source: "file",
        cookies: [
          { name: "a", value: "1", domain: "localhost", path: "/" },
          { name: "b", value: "2", domain: "localhost", path: "/elsewhere" },
          { name: "c", value: "3", domain: "example.org", path: "/" },
        ],
        userAgent: "Mozilla/5.0 (the sign-in's)",
        hash: "h",
      };
      const { requests, client } = answering(() => setting(200, []));
      yield* makeBrowser(client, credential).get(c.url, { _tag: "navigation" });
      expect(asked(requests[0]!)).toEqual(sent(c.rawHeaders));
      expect(requests[0]!.headers["user-agent"]).toBe("Mozilla/5.0 (the sign-in's)");
    }),
);

// As in the capture: /set answers a redirect setting `a=1` (the echo
// server's own header), which Firefox sends to /hop on its host, and not
// on to the other site /hop redirects to.
it.effect(
  "a cookie an answer sets goes with the browser's next request to its site, where Firefox puts it",
  () =>
    Effect.gen(function* () {
      const { requests, client } = answering((u) =>
        u.pathname === "/set"
          ? setting(302, ["a=1; Path=/; SameSite=Lax"], "/hop")
          : setting(200, []),
      );
      const browser = makeBrowser(client, undefined);
      yield* browser.get("http://localhost:8780/set", { _tag: "navigation" });
      const hop = captured.requests.navigationWithCookie;
      yield* browser.get(hop.url, { _tag: "navigation" });
      const next = captured.requests.navigationAfterCrossSiteRedirect;
      yield* browser.get(next.url, { _tag: "navigation" });
      expect(asked(requests[1]!)).toEqual(sent(hop.rawHeaders));
      expect(asked(requests[2]!)).toEqual(sent(next.rawHeaders));
    }),
);

const sid: Cookie = { name: "sid", value: "old", domain: ".example.org", path: "/" };
// Each row: the sign-in's cookies, a link whose answer sets cookies, then
// each link asked after it with the `Cookie` it carries.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "replaces the sign-in's cookie of its name, domain and path, in its place",
    [sid, { name: "z", value: "9", domain: ".example.org", path: "/" }],
    "https://www.example.org/",
    ["sid=new; Domain=example.org; Path=/"],
    [["https://www.example.org/", "sid=new; z=9"]],
  ],
  [
    "deletes one it sets with no time left",
    [sid],
    "https://www.example.org/",
    ["sid=; Domain=example.org; Path=/; Max-Age=0"],
    [["https://www.example.org/", undefined]],
  ],
  [
    "deletes one it sets to expire in the past",
    [sid],
    "https://www.example.org/",
    ["sid=; Domain=example.org; Path=/; Expires=Thu, 01 Jan 2026 00:00:00 GMT"],
    [["https://www.example.org/", undefined]],
  ],
  [
    "ignores one for a domain the answering host isn't under",
    [],
    "https://www.example.org/",
    ["x=1; Domain=other.org; Path=/"],
    [
      ["https://www.other.org/", undefined],
      ["https://www.example.org/", undefined],
    ],
  ],
  [
    "sends one with no domain to its host alone",
    [],
    "https://www.example.org/",
    ["h=1; Path=/"],
    [
      ["https://img.example.org/", undefined],
      ["https://www.example.org/", "h=1"],
    ],
  ],
  [
    "gives one with no path the directory of the link that set it",
    [],
    "https://example.org/a/b",
    ["p=1"],
    [
      ["https://example.org/a/c", "p=1"],
      ["https://example.org/x", undefined],
    ],
  ],
  [
    "sends longer paths first, then those set earlier",
    [{ name: "a", value: "1", domain: ".example.org", path: "/" }],
    "https://example.org/a/b",
    ["b=2; Path=/a", "c=3; Path=/"],
    [["https://example.org/a/x", "b=2; a=1; c=3"]],
  ],
  [
    "keeps none for a domain of one label",
    [],
    "https://foo.com/",
    ["x=1; Domain=com; Path=/"],
    [
      ["https://bar.com/", undefined],
      ["https://foo.com/", undefined],
    ],
  ],
  [
    "keeps none for a domain an address sets",
    [],
    "http://192.168.1.5/",
    ["x=1; Domain=168.1.5; Path=/"],
    [["http://192.168.1.5/", undefined]],
  ],
  [
    "keeps no Secure one set over plain http",
    [],
    "http://example.org/",
    ["s=1; Path=/; Secure"],
    [["https://example.org/", undefined]],
  ],
  [
    "sends a Secure one over https alone",
    [],
    "https://example.org/",
    ["s=1; Path=/; Secure"],
    [
      ["http://example.org/", undefined],
      ["https://example.org/", "s=1"],
    ],
  ],
  [
    "sends no sign-in cookie that has expired",
    [{ ...sid, expires: at / 1_000_000 - 1 }],
    "https://www.example.org/",
    [],
    [["https://www.example.org/", undefined]],
  ],
] as const)(
  "a browser keeps the cookies its answers set as Firefox does: %s",
  ([, cookies, setAt, setCookies, then]) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(at / 1000);
      const { requests, client } = answering((u) =>
        u.href === setAt ? setting(200, setCookies) : setting(200, []),
      );
      const browser = makeBrowser(client, {
        site: "example.org",
        source: "file",
        cookies,
        hash: "h",
      });
      yield* browser.get(setAt, { _tag: "navigation" });
      for (const [url] of then) yield* browser.get(url, { _tag: "navigation" });
      expect(requests.slice(1).map((r) => r.headers["cookie"])).toEqual(
        then.map(([, cookie]) => cookie),
      );
    }),
);

it.effect("a browser sends a cookie its answer gave a lifetime until that lifetime ends", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at / 1000);
    const { requests, client } = answering((u) =>
      u.pathname === "/set" ? setting(200, ["t=1; Path=/; Max-Age=60"]) : setting(200, []),
    );
    const browser = makeBrowser(client, undefined);
    yield* browser.get("https://example.org/set", { _tag: "navigation" });
    yield* browser.get("https://example.org/", { _tag: "navigation" });
    yield* TestClock.adjust("61 seconds");
    yield* browser.get("https://example.org/", { _tag: "navigation" });
    expect(requests.slice(1).map((r) => r.headers["cookie"])).toEqual(["t=1", undefined]);
  }),
);

// Fetch Metadata's site is the scheme with the registrable domain, so a
// host under the page's own domain is the same site, and one under another
// is not, however alike their names, nor one a scheme apart.
it.each([
  ["https://imgur.com/gallery/x", "https://i.imgur.com/a.jpg", "same-site", "https://imgur.com/"],
  [
    "https://www.bbc.co.uk/news",
    "https://news.bbc.co.uk/a.jpg",
    "same-site",
    "https://www.bbc.co.uk/",
  ],
  [
    "https://www.bbc.co.uk/news",
    "https://ichef.bbci.co.uk/a.jpg",
    "cross-site",
    "https://www.bbc.co.uk/",
  ],
  [
    "https://www.youtube.com/watch?v=x",
    "https://i.ytimg.com/vi/x/hq.jpg",
    "cross-site",
    "https://www.youtube.com/",
  ],
  ["http://example.org/", "https://img.example.org/a.jpg", "cross-site", "http://example.org/"],
])("a picture from %s at %s is %s, naming only the page's origin", (page, url, site, referer) => {
  const headers = browserGet(url, { _tag: "image", page }, [], undefined, at).headers;
  expect(headers["sec-fetch-site"]).toBe(site);
  expect(headers["referer"]).toBe(referer);
});

// The default referrer policy names nothing from https to http, and over
// plain http Firefox sends no Fetch Metadata.
it("a plain-http picture on an https page names no page and sends no Fetch Metadata", () => {
  const headers = browserGet(
    "http://img.example.org/a.jpg",
    { _tag: "image", page: "https://example.org/" },
    [],
    undefined,
    at,
  ).headers;
  expect(headers["referer"]).toBeUndefined();
  expect(Object.keys(headers).filter((n) => n.startsWith("sec-fetch-"))).toEqual([]);
});

// Since the request names every encoding Firefox takes, the answer may come
// in any of them.
const answer = (headers: Record<string, string>, body: Uint8Array) =>
  HttpClientResponse.fromWeb(
    HttpClientRequest.get("https://example.org/"),
    new Response(body, { headers }),
  );
const picture = Buffer.from("a picture's bytes ".repeat(64));

it.each([
  ["identity", undefined, picture],
  ["gzip", "gzip", zlib.gzipSync(picture)],
  ["deflate", "deflate", zlib.deflateSync(picture)],
  ["raw deflate", "deflate", zlib.deflateRawSync(picture)],
  ["br", "br", zlib.brotliCompressSync(picture)],
  ["zstd", "zstd", zlib.zstdCompressSync(picture)],
  ["gzip, then br", "gzip, br", zlib.brotliCompressSync(zlib.gzipSync(picture))],
] as const)("an answer's body in %s reads as what was sent", async (_, encoding, body) => {
  const res = answer(encoding === undefined ? {} : { "content-encoding": encoding }, body);
  expect(await Effect.runPromise(decodedBody(res, 1 << 20))).toEqual({
    _tag: "body",
    bytes: picture,
  });
});

it.effect("an answer over the cap, as sent or once decoded, gives no body", () =>
  Effect.gen(function* () {
    expect(yield* decodedBody(answer({}, Buffer.alloc(4096, 1)), 4095)).toEqual({ _tag: "over" });
    // Small streams of zeros that open to more than the cap.
    const zeros = Buffer.alloc(1 << 20);
    for (const [encoding, packed] of [
      ["gzip", zlib.gzipSync(zeros)],
      ["deflate", zlib.deflateSync(zeros)],
    ] as const)
      expect(yield* decodedBody(answer({ "content-encoding": encoding }, packed), 4095)).toEqual({
        _tag: "over",
      });
  }),
);

it.effect(
  "an answer in an encoding Firefox doesn't name, or that doesn't decode, gives no body",
  () =>
    Effect.gen(function* () {
      for (const encoding of ["compress", "gzip"])
        expect(
          yield* decodedBody(answer({ "content-encoding": encoding }, picture), 1 << 20),
        ).toEqual({ _tag: "encoding", encoding });
    }),
);

it.effect("an answer whose stream breaks fails rather than giving a body", () =>
  Effect.gen(function* () {
    const broken = HttpClientResponse.fromWeb(
      HttpClientRequest.get("https://example.org/"),
      new Response(Stream.toReadableStream(Stream.fail(new Error("reset")))),
    );
    expect((yield* Effect.result(decodedBody(broken, 1 << 20)))._tag).toBe("Failure");
  }),
);

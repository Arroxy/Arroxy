import * as zlib from "node:zlib";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { browserGet, decodedBody, makeBrowser } from "../src/browsers.ts";
import type { Cookie } from "../src/signins.ts";
import captured from "./captured/firefox-requests.json" with { type: "json" };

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
        account: "a",
        surely: "a",
      });
      yield* browser.get(setAt, { _tag: "navigation" });
      for (const [url] of then) yield* browser.get(url, { _tag: "navigation" });
      expect(requests.slice(1).map((r) => r.headers["cookie"])).toEqual(
        then.map(([, cookie]) => cookie),
      );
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

// Since the request names every encoding Firefox takes, the answer may come
// in any of them.
const answer = (headers: Record<string, string>, body: Uint8Array) =>
  HttpClientResponse.fromWeb(
    HttpClientRequest.get("https://example.org/"),
    new Response(body, { headers }),
  );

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

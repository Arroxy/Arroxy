// The route each of Host's own requests goes out on (http.ts, routes.ts),
// against servers of the test's own on loopback.

import * as http from "node:http";
import * as https from "node:https";
import type { AddressInfo, LookupFunction } from "node:net";
import * as tls from "node:tls";
import { selfSigned } from "@arroxy/dev/selfSigned";
import Undici from "@effect/platform-node/Undici";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { makeAgents, readBody } from "../src/http.ts";
import { currentRoute, dispatcherFor, makeRoutes } from "../src/routes.ts";
import type { Route } from "../src/settings.ts";
import type { Micros } from "../src/time.ts";

const direct: Route = { _tag: "direct" };

// A server that answers what `answer` says, and each request's URL, whole
// when it came as to a proxy, with the range it asked for.
const serving = (
  answer: (
    url: string,
  ) => { readonly to: string; readonly status?: number } | { readonly body: string },
  secure = false,
) =>
  Effect.gen(function* () {
    const seen: Array<readonly [string, string | undefined]> = [];
    const answers: http.RequestListener = (req, res) => {
      seen.push([req.url ?? "", req.headers.range]);
      const a = answer(req.url ?? "");
      if ("to" in a) res.writeHead(a.status ?? 302, { location: a.to }).end("moved");
      else res.writeHead(200).end(a.body);
    };
    const server = secure ? https.createServer(selfSigned, answers) : http.createServer(answers);
    yield* Effect.acquireRelease(
      Effect.promise(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r))),
      () =>
        Effect.sync(() => {
          server.closeAllConnections();
          server.close();
        }),
    );
    return {
      seen,
      url: `http${secure ? "s" : ""}://127.0.0.1:${(server.address() as AddressInfo).port}`,
    };
  });
const agents = (routeTo: (url: string) => Effect.Effect<Route, unknown>) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      makeAgents(
        currentRoute(
          makeRoutes(() => Effect.void),
          routeTo,
        ).to,
      ),
    ),
    (a) => a.close,
  );
const nearby = agents(() => Effect.succeed(direct));
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

it.effect(
  "a redirect goes out on its own host's route, from a direct host to a proxied one and back, asking for the same bytes",
  () =>
    Effect.gen(function* () {
      const near = yield* serving((url) =>
        url === "/release" ? { to: "http://assets.example/file" } : { body: "from the near host" },
      );
      const proxy = yield* serving((url) =>
        url === "http://releases.example/file"
          ? { to: `${near.url}/file` }
          : { body: "through the proxy" },
      );
      const { request } = yield* agents((url) =>
        Effect.succeed(url.startsWith(near.url) ? direct : { _tag: "proxy", url: proxy.url }),
      );
      const get = (url: string) =>
        Effect.flatMap(request(url, { range: "bytes=5-" }), (res) => readBody(res, 100));
      expect(text(yield* get(`${near.url}/release`))).toBe("through the proxy");
      expect(near.seen).toEqual([["/release", "bytes=5-"]]);
      expect(proxy.seen).toEqual([["http://assets.example/file", "bytes=5-"]]);
      expect(text(yield* get("http://releases.example/file"))).toBe("from the near host");
      expect(proxy.seen.slice(1)).toEqual([["http://releases.example/file", "bytes=5-"]]);
      expect(near.seen.slice(1)).toEqual([["/file", "bytes=5-"]]);
    }).pipe(Effect.scoped),
);

it.effect(
  "every kind of redirect is followed, 5 in a row at most, the answer to the last being the request's, and one to no address fails",
  () =>
    Effect.gen(function* () {
      const { request } = yield* nearby;
      const host = yield* serving((url) => {
        const status = Number(url.slice(1));
        if (status > 0) return { to: "/there", status };
        if (url === "/there") return { body: "there" };
        return { to: url === "/bad" ? "http://" : url === "/none" ? "" : "/again" };
      });
      for (const status of [301, 302, 303, 307, 308]) {
        const res = yield* request(`${host.url}/${status}`);
        expect([status, text(yield* readBody(res, 100))]).toEqual([status, "there"]);
      }
      host.seen.length = 0;
      const last = yield* request(`${host.url}/first`);
      yield* last.drop;
      expect(last.status).toBe(302);
      expect(host.seen.map(([url]) => url)).toEqual(["/first", ...Array(5).fill("/again")]);
      expect(yield* Effect.flip(request(`${host.url}/bad`))).toEqual({
        reason: "a redirect to no address: http://",
        answered: true,
      });
      // A redirect that names nowhere is the answer itself.
      const none = yield* request(`${host.url}/none`);
      yield* none.drop;
      expect(none.status).toBe(302);
    }).pipe(Effect.scoped),
);

it.effect("a redirect from https to plain http fails, sending nothing there", () =>
  Effect.gen(function* () {
    // Trusts the test's own certificate, as the system's store would.
    const trusted = tls.getCACertificates("default");
    yield* Effect.acquireRelease(
      Effect.sync(() => tls.setDefaultCACertificates([...trusted, selfSigned.cert])),
      () => Effect.sync(() => tls.setDefaultCACertificates(trusted)),
    );
    const plain = yield* serving(() => ({ body: "over http" }));
    const secure = yield* serving(
      (url) =>
        url === "/here" ? { body: "over https" } : { to: url === "/off" ? plain.url : "/here" },
      true,
    );
    const { request } = yield* nearby;
    expect(yield* Effect.flip(request(`${secure.url}/off`))).toMatchObject({
      reason: expect.stringContaining("a redirect off https"),
      answered: true,
    });
    expect(plain.seen).toEqual([]);
    expect(text(yield* readBody(yield* request(`${secure.url}/on`), 100))).toBe("over https");
  }).pipe(Effect.scoped),
);

it.effect(
  "a request fails as one nothing answered when nothing listens, and when the route can't be read or is a proxy Arroxy can't use, sending nothing",
  () =>
    Effect.gen(function* () {
      const near = yield* nearby;
      // The discard port, which nothing listens on.
      expect(yield* Effect.flip(near.request("http://127.0.0.1:9/"))).toMatchObject({
        reason: expect.stringContaining("ECONNREFUSED"),
        answered: false,
      });
      const host = yield* serving(() => ({ body: "here" }));
      const unread = yield* agents(() => Effect.fail("the database is closed"));
      expect(yield* Effect.flip(unread.request(host.url))).toMatchObject({ answered: false });
      const socks4 = yield* agents(() =>
        Effect.succeed<Route>({ _tag: "proxy", url: "socks4://127.0.0.1:1080" }),
      );
      expect(yield* Effect.flip(socks4.request(host.url))).toMatchObject({ answered: false });
      expect(host.seen).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect(
  "a host with an IPv4 and an IPv6 address answers over the one this computer reaches, though the core is busy for a moment as it connects",
  () =>
    Effect.gen(function* () {
      const host = yield* serving(() => ({ body: "here" }));
      // The server listens on the first address alone, as on a computer without IPv6.
      const lookup = ((_name, _options, found) => {
        found(null, [
          { address: "127.0.0.1", family: 4 },
          { address: "::1", family: 6 },
        ]);
        // The connection has begun: the thread stays busy past Node's own limit for an address.
        for (const until = performance.now() + 400; performance.now() < until;);
      }) as LookupFunction;
      const agent = yield* Effect.acquireRelease(
        Effect.sync(() => dispatcherFor(direct, { connect: { lookup } })),
        (a) => Effect.promise(() => a.destroy()),
      );
      const url = host.url.replace("127.0.0.1", "two.example");
      const got = yield* Effect.promise(() =>
        Undici.request(url, { dispatcher: agent }).then((r) => r.body.text()),
      );
      expect(got).toBe("here");
    }).pipe(Effect.scoped),
);

it.effect(
  "work of Host's own that any of several addresses can answer is held only while the route to each of them is down",
  () =>
    Effect.gen(function* () {
      const at = 1_000_000 as Micros;
      // An address no request can go out on, which is down from the first.
      const down: Route = { _tag: "proxy", url: "", computer: true };
      const route = currentRoute(
        makeRoutes(() => Effect.void),
        (url) => Effect.succeed(url.includes("near.example") ? direct : down),
      );
      const far = ["https://far.example/a", "https://far.example/b"];
      for (const held of [route.gate, route.downAfter]) {
        expect(yield* held(far, at)).toMatchObject({ code: "system_proxy_down" });
        expect(yield* held([...far, "https://near.example/a"], at)).toBeUndefined();
      }
    }),
);

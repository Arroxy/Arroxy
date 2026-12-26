// Host's tools against a local server serving made-up archives, signed
// with a key the test makes; nothing here runs what it installs.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as http2 from "node:http2";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import * as tls from "node:tls";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Queue, Random, Scope } from "effect";
import { TestClock } from "effect/testing";
import type { ToolName } from "@arroxy/engine/values";
import { type Build, encodeList, type Manifest } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { packTarBr } from "@arroxy/manifest/tar";
import { makeHost } from "../src/host.ts";
import { fixedMounts } from "./mounts.ts";
import { makeRoutes } from "../src/routes.ts";
import { LOOPBACK, servedRoute } from "./served-route.ts";
import type { Route } from "../src/settings.ts";
import { browserReader } from "../src/sites.ts";
import {
  makeTools,
  type Readied,
  type SetupReport,
  LOOK_KEY,
  toolKey,
  toolOps,
  toolWords,
} from "../src/tools.ts";
import { openFresh } from "./fresh.ts";
import { selfSigned } from "@arroxy/dev/selfSigned";
import { tempFolder } from "@arroxy/dev/temp";

// A delete Windows refuses while a file is open or Defender scans it
// (EBUSY), made to happen on any OS: the next delete of each of `ps` fails,
// until the test's scope closes.
const refuseNextDelete = (...ps: ReadonlyArray<string>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const real = toolOps.remove;
      const refused = new Set(ps);
      toolOps.remove = (q) =>
        refused.delete(q)
          ? Effect.fail(
              Object.assign(new Error(`EBUSY: resource busy or locked, rm '${q}'`), {
                code: "EBUSY",
              }),
            )
          : real(q);
      return real;
    }),
    (real) => Effect.sync(() => void (toolOps.remove = real)),
  );

// Watches for the delete of `p`: what it gives waits until it has gone.
const deleted = (p: string) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => {
        const real = toolOps.remove;
        const gone = Deferred.makeUnsafe<void>();
        toolOps.remove = (q) =>
          q === p ? Effect.tap(real(q), () => Deferred.succeed(gone, undefined)) : real(q);
        return { real, gone };
      }),
      ({ real }) => Effect.sync(() => void (toolOps.remove = real)),
    ),
    ({ gone }) => Deferred.await(gone),
  );

const keys = generateKeys();
const tmp = () => tempFolder("tools");

// A tool's archive: its program in a folder, as FFmpeg's builds keep
// theirs, and a library beside it.  Bug: the installer's manifest named
// nested files with Windows' own separator, which the list's `files`
// never use, so on Windows every FFmpeg install failed its check.
const archive = async (program = crypto.randomBytes(4096)) => {
  const src = tmp();
  fs.mkdirSync(path.join(src, "lib", "certifi"), { recursive: true });
  fs.mkdirSync(path.join(src, "bin"));
  fs.writeFileSync(path.join(src, "bin", "yt-dlp_linux"), program, { mode: 0o755 });
  fs.writeFileSync(path.join(src, "lib", "libpython.so"), "library");
  fs.writeFileSync(path.join(src, "lib", "certifi", "cacert.pem"), "roots");
  const file = path.join(tmp(), "yt-dlp.tar.br");
  await packTarBr(src, file);
  const bytes = fs.readFileSync(file);
  return { bytes, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
};

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

// Serves bytes whole, or from where a Range asks.
const serve =
  (bytes: Uint8Array): Handler =>
  (req, res) => {
    const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
    if (from > 0)
      res.writeHead(206, {
        "content-range": `bytes ${from}-${bytes.length - 1}/${bytes.length}`,
        "content-length": bytes.length - from,
      });
    else res.writeHead(200, { "content-length": bytes.length });
    res.end(Buffer.from(bytes).subarray(from));
  };

const server = Effect.acquireRelease(
  Effect.callback<{
    readonly url: string;
    readonly routes: Map<string, Handler>;
    readonly seen: Array<{ readonly path: string; readonly range?: string }>;
    readonly close: () => void;
  }>((resume) => {
    const routes = new Map<string, Handler>();
    const seen: Array<{ path: string; range?: string }> = [];
    const s = http.createServer((req, res) => {
      seen.push({
        path: req.url ?? "",
        ...(req.headers.range === undefined ? {} : { range: req.headers.range }),
      });
      const h = routes.get(req.url ?? "");
      if (h === undefined) res.writeHead(404).end();
      else h(req, res);
    });
    s.listen(0, "127.0.0.1", () =>
      resume(
        Effect.succeed({
          url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`,
          routes,
          seen,
          close: () => s.closeAllConnections(),
        }),
      ),
    );
  }),
  (s) => Effect.sync(s.close),
);

const listOf = (
  sequence: number,
  versions: ReadonlyArray<{ version: string; build: Build }>,
  expires = "2099-01-01T00:00:00Z",
): Manifest => ({
  format: 1,
  sequence,
  expires,
  hosts: [],
  consentRegions: [],
  tools: {
    "yt-dlp": {
      versions: versions.map((v) => ({ version: v.version, platforms: { "linux-x64": v.build } })),
    },
  },
  refused: [],
  orders: {},
});
const signed = (l: Manifest, key = keys.privateKey) => {
  const list = encodeList(l);
  return { list, signature: sign(list, key) };
};
const build = (url: string, a: { bytes: Uint8Array; sha256: string }): Build => ({
  url,
  sha256: a.sha256,
  size: a.bytes.length,
  files: { "yt-dlp": "bin/yt-dlp_linux" },
  env: { LD_LIBRARY_PATH: "${dir}/lib" },
});

// Host's tools in a temp data folder, with the keys, changes and setup
// reports it emits queued, and `wanted` and the core's stamp time as the
// test sets them, allowed to download what no step waits for.
// `host`: the one host the built-in list names, which newer lists come from.
// `onChange` runs at each change Host tells, in the same step as what made it.
const setup = (
  list: Manifest,
  options: { host?: string; data?: string; version?: string; onChange?: () => void } = {},
) =>
  Effect.gen(function* () {
    const { data: given, host, onChange, ...more } = options;
    const data =
      given ??
      (yield* Effect.acquireRelease(Effect.sync(tmp), (d) =>
        Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      ));
    const keyQueue = yield* Queue.unbounded<string>();
    const changes = yield* Queue.unbounded<void>();
    const reports = yield* Queue.unbounded<SetupReport>();
    const progressed = yield* Queue.unbounded<ToolName>();
    const refusedChanges = { n: 0 };
    const want = { yes: true };
    const clock = { stamp: 0 };
    const route: { now: Route } = { now: { _tag: "direct" } };
    const folder = path.join(data, "tools");
    const served = servedRoute(
      makeRoutes((k) => Queue.offer(keyQueue, k)),
      LOOPBACK,
      Effect.sync(() => route.now),
    );
    // Each look for a list, and each download, as it asks whether the route
    // answers, before any request goes out.
    const looks = { n: 0 };
    // Each setup of its own, as it reads what is known of the route.
    const readsKnown = yield* Queue.unbounded<void>();
    const tools = makeTools(
      {
        folder,
        builtIn: signed(host === undefined ? list : { ...list, hosts: [host] }),
        publicKey: keys.publicKey,
        platform: "linux-x64",
        ...more,
      },
      {
        route: {
          ...served,
          gate: (urls, at) =>
            Effect.suspend(() => {
              looks.n++;
              return served.gate(urls, at);
            }),
          known: (urls, at) =>
            Effect.andThen(Queue.offer(readsKnown, undefined), served.known(urls, at)),
        },
        wanted: () => Effect.succeed(want.yes),
        stamp: Effect.sync(() => clock.stamp),
        onKey: (k) => Queue.offer(keyQueue, k),
        onChange: Effect.andThen(
          Effect.sync(() => onChange?.()),
          Queue.offer(changes, undefined),
        ),
        onRefused: Effect.sync(() => void refusedChanges.n++),
        onSetup: (r) => Queue.offer(reports, r),
        onProgress: (t) => Queue.offer(progressed, t),
      },
    );
    // As the daemon tells it once the queue's want is known: going.
    yield* tools.allowUnasked(true);
    yield* Queue.clear(changes);
    const key = (tool: ToolName) =>
      Effect.gen(function* () {
        while ((yield* Queue.take(keyQueue)) !== toolKey(tool));
      });
    return {
      tools,
      data,
      folder,
      key,
      changes,
      reports,
      progressed,
      want,
      clock,
      refusedChanges,
      route,
      looks,
      readsKnown,
      keyQueue,
    };
  });

// Publishes `l` on the server, naming it as the host of the list after.
const publishList = (srv: Effect.Success<typeof server>, l: Manifest) => {
  const s = signed({ ...l, hosts: [srv.url] });
  srv.routes.set("/manifest.json", serve(s.list));
  srv.routes.set("/manifest.json.sig", serve(s.signature));
};

// Starts the tools as the daemon does, for the rest of the test, with `l`
// published, and returns once start's own fetch has found it the same, so
// the test's `refreshList` is the one that takes a newer list.
const startServing = (
  srv: Effect.Success<typeof server>,
  t: Effect.Success<ReturnType<typeof setup>>,
  l: Manifest,
) =>
  Effect.gen(function* () {
    publishList(srv, l);
    yield* t.tools.start;
    yield* Queue.take(t.changes);
  });

const S = 1_000_000; // a second, in the core's microseconds
const tag = (r: Readied) => (r._tag === "hold" ? r.hold.code : r._tag);

it.effect("sets a tool up once for every caller, with progress, then answers it ready", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const { tools, folder, key, progressed } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    const first = yield* tools.ensureTool("yt-dlp", 1);
    expect(first).toMatchObject({
      _tag: "hold",
      hold: {
        code: "tool_setup",
        params: { tool: "yt-dlp" },
        keys: [toolKey("yt-dlp")],
        startNow: false,
      },
    });
    expect(tag(yield* tools.ensureTool("yt-dlp", 2))).toBe("tool_setup");
    expect(tools.tools()).toMatchObject([
      { tool: "yt-dlp", newest: "1", state: "setting_up", progress: { total: a.bytes.length } },
    ]);
    // The held steps' progress, told as it moves.
    expect(tools.progress("yt-dlp")).toMatchObject({ total: a.bytes.length, unit: "bytes" });
    expect(yield* Queue.take(progressed)).toBe("yt-dlp");
    yield* key("yt-dlp");
    expect(tools.progress("yt-dlp")).toBeUndefined();
    const ready = yield* tools.ensureTool("yt-dlp", 3);
    const dir = path.join(folder, "yt-dlp", "1");
    expect(ready).toEqual({
      _tag: "ready",
      ref: {
        tool: "yt-dlp",
        version: "1",
        dir,
        files: { "yt-dlp": path.join(dir, "bin", "yt-dlp_linux") },
        env: { LD_LIBRARY_PATH: `${dir}/lib` },
      },
    });
    expect(fs.readFileSync(path.join(dir, "lib", "libpython.so"), "utf8")).toBe("library");
    expect(srv.seen).toEqual([{ path: "/y.tar.br" }]);
    expect(tools.tools()).toEqual([{ tool: "yt-dlp", version: "1", state: "ready" }]);
    expect(fs.readdirSync(path.join(folder, ".partial"))).toEqual([]);
    expect(yield* tools.ensureTool("js-runtime", 4)).toMatchObject({
      _tag: "ready",
      ref: {
        tool: "js-runtime",
        files: { node: process.execPath },
        env: { ELECTRON_RUN_AS_NODE: "1" },
      },
    });
  }),
);

// Hosts are untrusted, each serving what the signed list names.
it.effect(
  "a list no host answers for is unreachable, with no proxy to wait for, where its hosts are asked directly",
  () =>
    Effect.gen(function* () {
      // Nothing listens there.
      const { tools } = yield* setup(listOf(5, []), {
        host: `http://127.0.0.1:${yield* freePort}`,
      });
      expect(yield* tools.refreshList).toBe("unreachable");
    }),
);

it.effect(
  "takes the next list from the hosts the list in force names, in turn, past one that serves none, a bad one, an older one or the one in force, and refuses a list only when no host serves the one in force or a newer one",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const [a, b] = [`${srv.url}/a`, `${srv.url}/b`];
      const on = (host: string, s: { list: Uint8Array; signature: Uint8Array }) => {
        const at = host.slice(srv.url.length);
        srv.routes.set(`${at}/manifest.json`, serve(s.list));
        srv.routes.set(`${at}/manifest.json.sig`, serve(s.signature));
      };
      const hosts = [a, b];
      const { tools } = yield* setup({ ...listOf(5, []), hosts });
      // Nothing served anywhere.
      expect(yield* tools.refreshList).toBe("unreachable");
      // The first host serves nothing, the second the newer list.
      on(b, signed({ ...listOf(6, []), hosts }));
      expect(yield* tools.refreshList).toBe("newer");
      // A list signed by another key on the first host, the same list on the second.
      on(a, signed({ ...listOf(7, []), hosts }, generateKeys().privateKey));
      expect(yield* tools.refreshList).toBe("same");
      expect(yield* tools.notices).toEqual([]);
      // Badly signed on both.
      on(b, signed({ ...listOf(7, []), hosts }, generateKeys().privateKey));
      expect(yield* tools.refreshList).toBe("rejected");
      expect(yield* tools.notices).toMatchObject([
        { code: "manifest_rejected", params: { why: "signature" } },
      ]);
      // The first host serves the list in force, the second a newer one.
      on(a, signed({ ...listOf(6, []), hosts }));
      on(b, signed({ ...listOf(7, []), hosts }));
      expect(yield* tools.refreshList).toBe("newer");
      // The first host lags with an older list, the second serves the one in force.
      expect(yield* tools.refreshList).toBe("same");
      expect(yield* tools.notices).toEqual([]);
      // The newer list moves its hosts: the next comes from there alone.
      const c = `${srv.url}/c`;
      on(a, signed({ ...listOf(8, []), hosts: [c] }));
      expect(yield* tools.refreshList).toBe("newer");
      const from = srv.seen.length;
      on(c, signed({ ...listOf(9, []), hosts: [c] }));
      expect(yield* tools.refreshList).toBe("newer");
      expect(srv.seen.slice(from).map((r) => r.path)).toEqual([
        "/c/manifest.json.sig",
        "/c/manifest.json",
      ]);
      // Unchanged, it costs the host its signature alone.
      const after = srv.seen.length;
      expect(yield* tools.refreshList).toBe("same");
      expect(srv.seen.slice(after).map((r) => r.path)).toEqual(["/c/manifest.json.sig"]);
    }),
);

it.effect(
  "runs a gated version from the release it is for on, in the list it ships, fetches or stored, and an older Arroxy goes on with the one every release runs",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const v = (version: string) => ({
        version,
        build: build(`https://example.test/${version}`, a),
      });
      const plain = listOf(5, [v("1")]);
      const [second] = listOf(5, [v("2")]).tools["yt-dlp"]!.versions;
      const gated = (sequence: number): Manifest => ({
        ...plain,
        sequence,
        tools: {
          "yt-dlp": { ...plain.tools["yt-dlp"]!, gated: [{ ...second!, if: { core: "1.0.1" } }] },
        },
      });
      const newest = (t: Effect.Success<ReturnType<typeof setup>>) =>
        Effect.map(t.tools.ensureTool("yt-dlp", 1), () => t.tools.tools()[0]?.newest);
      for (const [version, runs] of [
        ["1.0.0", "1"],
        ["1.0.1", "2"],
        ["1.1.0", "2"],
      ] as const) {
        expect(yield* newest(yield* setup(gated(5), { version })), version).toBe(runs);
        const t = yield* setup(plain, { host: srv.url, version });
        publishList(srv, gated(6));
        expect(yield* t.tools.refreshList).toBe("newer");
        expect(yield* newest(t), `${version}, fetched`).toBe(runs);
        // The next start of the same data folder, with the list it stored, which
        // it knows by its signature.
        const again = yield* setup(plain, { host: srv.url, version, data: t.data });
        const from = srv.seen.length;
        yield* again.tools.start;
        yield* Queue.take(again.changes);
        while (srv.seen.length === from) yield* Queue.take(again.changes);
        expect(yield* newest(again), `${version}, stored`).toBe(runs);
        expect(srv.seen.slice(from).map((r) => r.path)).not.toContain("/manifest.json");
      }
    }),
);

it.effect(
  "looks for a newer list at start and then about every hour, never evenly, telling of a refused one once",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const t = yield* setup(listOf(5, []), { host: srv.url });
      yield* startServing(srv, t, listOf(5, []));
      expect(t.looks.n).toBe(1);
      // What a wait for a newer downloader shows: the last look, and the next.
      const { last, next, now } = t.tools.looks();
      expect(now).toBe(false);
      expect((next! - last!) / 60_000_000).toBeGreaterThanOrEqual(54);
      expect((next! - last!) / 60_000_000).toBeLessThanOrEqual(66);
      // Told as a look starts, and once the next one's time is known.
      const keys = (yield* Queue.takeAll(t.keyQueue)).filter((k) => k === LOOK_KEY);
      expect(keys).toEqual([LOOK_KEY, LOOK_KEY]);
      const bad = signed({ ...listOf(6, []), hosts: [srv.url] }, generateKeys().privateKey);
      srv.routes.set("/manifest.json", serve(bad.list));
      srv.routes.set("/manifest.json.sig", serve(bad.signature));
      const waits: Array<number> = [];
      const told: Array<unknown> = [];
      // The minutes until the next look began, once it ended.  Each step is
      // shorter than the silence its hosts are given up after.
      const nextLook = Effect.gen(function* () {
        const { n } = t.looks;
        let steps = 0;
        for (; t.looks.n === n; steps++) yield* TestClock.adjust("20 seconds");
        yield* Queue.take(t.changes);
        return steps / 3;
      });
      for (let look = 2; look <= 6; look++) {
        waits.push(yield* nextLook);
        told.push(yield* t.tools.notices);
      }
      expect(Math.min(...waits)).toBeGreaterThanOrEqual(54);
      expect(Math.max(...waits)).toBeLessThanOrEqual(66 + 1 / 3);
      expect(new Set(waits).size).toBeGreaterThan(1);
      expect(told[0]).toMatchObject([{ code: "manifest_rejected" }]);
      for (const notices of told) expect(notices).toEqual(told[0]);
      publishList(srv, listOf(6, []));
      yield* nextLook;
      expect(yield* t.tools.notices).toEqual([]);
    }).pipe(Random.withSeed("looks")),
);

it.effect(
  "asked to look for a newer list, looks at once, one look for however many ask within ten minutes, or a minute when no host answered",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const t = yield* setup(listOf(5, []), { host: srv.url });
      yield* startServing(srv, t, listOf(5, []));
      const ask = Effect.forEach(Array.from({ length: 200 }), () => t.tools.lookForNewerTools, {
        concurrency: "unbounded",
        discard: true,
      });
      yield* ask; // within ten minutes of the start's own look
      yield* TestClock.adjust("10 minutes");
      expect(t.looks.n).toBe(1);
      publishList(srv, { ...listOf(6, []), refused: ["example\\.org/drm/"] });
      yield* ask;
      while (!t.tools.refuses("https://example.org/drm/1")) yield* Queue.take(t.changes);
      expect(t.looks.n).toBe(2);
      yield* TestClock.adjust("9 minutes");
      yield* ask;
      expect(t.looks.n).toBe(2);
      // After a look no host answered, a minute is enough.
      yield* TestClock.adjust("1 minute");
      srv.routes.set("/manifest.json.sig", (_, res) => void res.writeHead(503).end());
      expect(yield* t.tools.refreshList).toBe("unreachable");
      publishList(srv, listOf(7, []));
      yield* TestClock.adjust("59 seconds");
      yield* ask;
      expect(t.looks.n).toBe(3);
      yield* TestClock.adjust("1 second");
      yield* ask;
      while (t.tools.refuses("https://example.org/drm/1")) yield* Queue.take(t.changes);
      expect(t.looks.n).toBe(4);
    }),
);

it.effect(
  "sets a tool's update up again once a route change stopped it or its attempt failed",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, a) };
      const t = yield* setup(listOf(5, [v1]), { host: srv.url });
      const { tools, key, want, changes } = t;
      yield* tools.setUpAhead(["yt-dlp"]);
      yield* startServing(srv, t, listOf(5, [v1]));
      while (tools.tools()[0]?.state !== "ready") yield* key("yt-dlp");
      want.yes = false;
      publishList(srv, listOf(6, [v2, v1]));
      // v2 isn't served yet: its first attempt fails, and it tries again
      // while 1 runs.
      expect(yield* tools.refreshList).toBe("newer");
      yield* key("yt-dlp");
      expect(tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "updating" },
      ]);
      // Served now, its first request stalls after 100 bytes, as a dying route does.
      let stalled = false;
      srv.routes.set("/v2.tar.br", (req, res) => {
        if (stalled) return serve(a.bytes)(req, res);
        stalled = true;
        res.writeHead(200, { "content-length": a.bytes.length });
        res.write(a.bytes.subarray(0, 100));
      });
      yield* TestClock.adjust("5 seconds");
      // Past its backoff it is set up again, with no step asking.
      while (((tools.tools()[0]?.progress?.done ?? 0) as number) < 100) yield* Queue.take(changes);
      expect(tools.tools()).toMatchObject([
        { tool: "yt-dlp", version: "1", newest: "2", state: "updating" },
      ]);
      // A route change stops it, and starts it again on the new route.
      yield* tools.routeChanged;
      expect(tools.tools()).toMatchObject([
        { tool: "yt-dlp", version: "1", newest: "2", state: "updating" },
      ]);
      // The stop and the setup's end each emit the tool's key.
      while (tools.tools()[0]?.state === "updating") yield* key("yt-dlp");
      expect(tools.tools()).toEqual([{ tool: "yt-dlp", version: "2", state: "ready" }]);
    }),
);

// Bug: FFmpeg's setup stood at 0 bytes for 13 minutes on a first start: a
// host that said nothing was waited for 5 minutes, each host in turn.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  { silent: "accepts the request and says nothing", sends: [], from: undefined },
  { silent: "stops partway", sends: [100, 200], from: "bytes=200-" },
])(
  "a download whose host $silent goes on from the next host, with the bytes it has, 30 s after the last one came",
  ({ sends, from }) =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const asked = yield* Deferred.make<http.ServerResponse>();
      srv.routes.set(
        "/first/y.tar.br",
        (_, res) => void Deferred.doneUnsafe(asked, Exit.succeed(res)),
      );
      srv.routes.set("/next/y.tar.br", serve(a.bytes));
      const t = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/first/y.tar.br`, a) }]),
        { host: `${srv.url}/next` },
      );
      yield* t.tools.ensureTool("yt-dlp", 0);
      const res = yield* Deferred.await(asked);
      let sent = 0;
      for (const upTo of sends) {
        // A byte within the 30 s, however late, and the wait starts over.
        yield* TestClock.adjust("29 seconds");
        if (sent === 0) res.writeHead(200, { "content-length": a.bytes.length });
        res.write(a.bytes.subarray(sent, upTo));
        sent = upTo;
        while (t.tools.tools()[0]?.progress?.done !== sent) yield* Queue.take(t.changes);
      }
      yield* TestClock.adjust("29 seconds");
      expect(srv.seen.map((r) => r.path)).toEqual(["/first/y.tar.br"]);
      yield* TestClock.adjust("1 second");
      yield* t.key("yt-dlp");
      expect(srv.seen.slice(1)).toEqual([
        { path: "/next/y.tar.br", ...(from === undefined ? {} : { range: from }) },
      ]);
      expect(tag(yield* t.tools.ensureTool("yt-dlp", 1))).toBe("ready");
    }),
);

it.effect("a look for a newer list passes over a host that says nothing for 30 s", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const asked = yield* Deferred.make<void>();
    srv.routes.set("/a/manifest.json.sig", () => void Deferred.doneUnsafe(asked, Exit.void));
    const next = signed(listOf(6, []));
    srv.routes.set("/b/manifest.json", serve(next.list));
    srv.routes.set("/b/manifest.json.sig", serve(next.signature));
    const { tools } = yield* setup({ ...listOf(5, []), hosts: [`${srv.url}/a`, `${srv.url}/b`] });
    const look = yield* Effect.forkChild(tools.refreshList);
    yield* Deferred.await(asked);
    yield* TestClock.adjust("30 seconds");
    expect(yield* Fiber.join(look)).toBe("newer");
  }),
);

it.effect(
  "waits 5 s before a download's next try for as long as each try brings more of it, counted afresh once what it held failed its check, and longer each time one brings nothing",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const t = yield* setup(listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]));
      // Sends `more` bytes past those asked from, then cuts the connection; `wrong`, all
      // the rest, of another file.
      const cutAfter = (more: number | "wrong") =>
        srv.routes.set("/y.tar.br", (req, res) => {
          const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
          res.writeHead(from > 0 ? 206 : 200, {
            "content-length": a.bytes.length - from,
            ...(from > 0
              ? { "content-range": `bytes ${from}-${a.bytes.length - 1}/${a.bytes.length}` }
              : {}),
          });
          if (more === "wrong") return void res.end(Buffer.alloc(a.bytes.length - from, 7));
          res.write(a.bytes.subarray(from, from + more));
          cut = () => res.destroy();
          if (more === 0) cut();
        });
      let cut = () => {};
      let at = 0;
      const waits: Array<number> = [];
      let held = 0;
      for (const more of [100, 100, 100, 100, 0, 0, 0, "wrong", 100, 100] as const) {
        cutAfter(more);
        expect(tag(yield* t.tools.ensureTool("yt-dlp", at))).toBe("tool_setup");
        // Cut once the bytes are kept, so none is lost with the connection.
        if (more === "wrong") held = 0;
        else if (more > 0) {
          held += more;
          while (t.tools.tools()[0]?.progress?.done !== held) yield* Queue.take(t.changes);
          cut();
        }
        yield* t.key("yt-dlp");
        const r = yield* t.tools.ensureTool("yt-dlp", at);
        const until = r._tag === "hold" ? (r.hold.until ?? 0) : 0;
        waits.push((until - at) / S);
        // Brought by itself, no such download is told as one Arroxy can't get.
        if (more === 100) expect(yield* t.tools.notices).toEqual([]);
        yield* TestClock.adjust(`${(until - at) / S} seconds`);
        at = until;
      }
      expect(waits).toEqual([5, 5, 5, 5, 30, 120, 600, 600, 5, 5]);
    }),
);

// Bug: every tool's download from one host shared one HTTP/2 connection, and
// a try after a silence went out on it again, dead as it was.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  { route: "directly" },
  { route: "through a proxy" },
  { route: "through an HTTPS proxy" },
])(
  "a download that got no answer holds no_connection, then goes on over a new connection, $route",
  ({ route }) =>
    Effect.gen(function* () {
      const a = yield* Effect.promise(() => archive());
      // Trusts the test's own certificate, as the system's store would.
      const trusted = tls.getCACertificates("default");
      yield* Effect.acquireRelease(
        Effect.sync(() => tls.setDefaultCACertificates([...trusted, selfSigned.cert])),
        () => Effect.sync(() => tls.setDefaultCACertificates(trusted)),
      );
      // An HTTPS host that takes HTTP/2, as every one of ours does.  Its
      // first connection answers nothing.
      const silent = yield* Deferred.make<void>();
      let dead: object | undefined;
      const host = http2.createSecureServer({ ...selfSigned, allowHTTP1: true }, (req, res) => {
        const on = req.httpVersionMajor === 2 ? req.stream.session! : req.socket;
        dead ??= on;
        if (on === dead) return void Deferred.doneUnsafe(silent, Exit.void);
        res.writeHead(200, { "content-length": a.bytes.length });
        res.end(a.bytes);
      });
      const tunnel = (req: http.IncomingMessage, socket: net.Socket) => {
        const [name, port] = String(req.url).split(":");
        const far = net.connect(Number(port), name, () => {
          socket.write("HTTP/1.1 200 OK\r\n\r\n");
          far.pipe(socket).pipe(far);
        });
        far.on("error", () => socket.destroy());
        socket.on("error", () => far.destroy());
        opened.add(socket).add(far);
      };
      const opened = new Set<net.Socket>();
      host.on("connection", (s: net.Socket) => opened.add(s));
      const portOf = (s: net.Server) =>
        Effect.acquireRelease(
          Effect.callback<number>((resume) => {
            s.listen(0, "127.0.0.1", () =>
              resume(Effect.succeed((s.address() as AddressInfo).port)),
            );
          }),
          () =>
            Effect.sync(() => {
              for (const c of opened) c.destroy();
              s.close();
            }),
        );
      const url = `https://127.0.0.1:${yield* portOf(host)}`;
      const t = yield* setup(listOf(1, [{ version: "1", build: build(`${url}/y.tar.br`, a) }]));
      if (route === "through a proxy")
        t.route.now = {
          _tag: "proxy",
          url: `http://127.0.0.1:${yield* portOf(http.createServer().on("connect", tunnel))}`,
        };
      // One that takes HTTP/2 too, where asked for it.
      if (route === "through an HTTPS proxy") {
        const proxy = http2.createSecureServer({ ...selfSigned, allowHTTP1: true });
        proxy.on("connection", (s: net.Socket) => opened.add(s)).on("connect", tunnel);
        t.route.now = { _tag: "proxy", url: `https://127.0.0.1:${yield* portOf(proxy)}` };
      }
      yield* t.tools.ensureTool("yt-dlp", 0);
      yield* Deferred.await(silent);
      yield* TestClock.adjust("30 seconds");
      yield* t.key("yt-dlp");
      expect(tag(yield* t.tools.ensureTool("yt-dlp", 30 * S))).toBe("no_connection");
      yield* TestClock.adjust("5 seconds");
      yield* t.tools.ensureTool("yt-dlp", 35 * S);
      yield* t.key("yt-dlp");
      expect(tag(yield* t.tools.ensureTool("yt-dlp", 36 * S))).toBe("ready");
    }),
);

// Bug: a second edit of the tool's file within a day failed the tool as
// "Something on this computer removes yt-dlp", blaming antivirus for the
// user's own change.
it.effect(
  "sets up again a tool whose file was changed, never blaming antivirus, even after a removal, and fails it as changed, telling the folder, at a third change within a day of the first, counted again after Set up again",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const { tools, key, folder } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      const ready = yield* tools.ensureTool("yt-dlp", 1);
      const file = ready._tag === "ready" ? (ready.ref.files["yt-dlp"] ?? "") : "";
      // Quarantined once and set up again, which a second removal would block.
      fs.rmSync(file);
      expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_setup");
      yield* key("yt-dlp");
      for (const at of [2, 4]) {
        fs.appendFileSync(file, "a user's change");
        expect(tag(yield* tools.ensureTool("yt-dlp", at))).toBe("tool_setup");
        yield* key("yt-dlp");
        expect(tag(yield* tools.ensureTool("yt-dlp", at + 1))).toBe("ready");
      }
      fs.appendFileSync(file, "a third change");
      expect(yield* tools.ensureTool("yt-dlp", 6)).toEqual({
        _tag: "failed",
        failure: { code: "tool_changed", params: { tool: "yt-dlp", version: "1", path: folder } },
      });
      expect(yield* tools.notices).toMatchObject([
        { code: "tool_changed", needsPerson: true, fix: { retryTool: "yt-dlp" }, show: folder },
      ]);
      // Set up again starts the count over; and changes more than a day
      // after the first of them start one of their own.
      yield* tools.retryTool("yt-dlp");
      yield* key("yt-dlp"); // Set up again's own, releasing the steps waiting
      const day = 86_400 * S;
      for (const at of [7, 2 * day, 2 * day + 2]) {
        fs.appendFileSync(file, "a change");
        expect(tag(yield* tools.ensureTool("yt-dlp", at))).toBe("tool_setup");
        yield* key("yt-dlp");
        expect(tag(yield* tools.ensureTool("yt-dlp", at + 1))).toBe("ready");
      }
    }),
);

it.effect(
  "tries again a delete of a broken version the disk refused, never blocking the tool",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const { tools, key, folder } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      const dir = path.join(folder, "yt-dlp", "1");
      fs.rmSync(path.join(dir, "bin", "yt-dlp_linux"));
      yield* refuseNextDelete(dir);
      expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_retry");
      // Past the backoff the delete goes through, and the version is set up again.
      expect(tag(yield* tools.ensureTool("yt-dlp", 10_000_000))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 10_000_001))).toBe("ready");
    }),
);

// A caller that is no step, as Sign-ins' read of the browser, has no
// wait to keep its tool wanted, so its one call keeps the setup going to
// its end.
it.effect("sets up to its end the tool a read of the browser's cookies asked for", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    const release = yield* Deferred.make<void>();
    srv.routes.set("/y.tar.br", (_, res) => {
      res.writeHead(200, { "content-length": a.bytes.length });
      res.write(a.bytes.subarray(0, 100));
      Effect.runFork(
        Effect.andThen(
          Deferred.await(release),
          Effect.sync(() => void res.end(a.bytes.subarray(100))),
        ),
      );
    });
    // Host over these tools, as the daemon makes it, with no step waiting.
    const data = yield* Effect.acquireRelease(Effect.sync(tmp), (d) =>
      Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(data);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const keyQueue = yield* Queue.unbounded<string>();
    const changes = yield* Queue.unbounded<void>();
    const host = makeHost(
      (k) => Queue.offer(keyQueue, k),
      {
        sql: db.sql,
        tools: {
          folder: path.join(data, "tools"),
          builtIn: signed(listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }])),
          publicKey: keys.publicKey,
          platform: "linux-x64",
        },
        routeTo: () => Effect.succeed({ _tag: "direct" }),
        wanted: () => Effect.succeed(false),
        stamp: Effect.succeed(0),
        onChange: Queue.offer(changes, undefined),
      },
      { mounts: fixedMounts },
    );
    yield* host.allowUnasked(true);
    expect(yield* browserReader(host, data)({ name: "firefox" })).toEqual({
      _tag: "unreadable",
      reason: "Arroxy is still setting up yt-dlp",
    });
    while (((host.tools()[0]?.progress?.done ?? 0) as number) < 100) yield* Queue.take(changes);
    yield* Deferred.succeed(release, undefined);
    while ((yield* Queue.take(keyQueue)) !== toolKey("yt-dlp"));
    expect(host.tools()).toEqual([{ tool: "yt-dlp", version: "1", state: "ready" }]);
  }),
);

// An own yt-dlp borrows the site-proof provider of Arroxy's build,
// so while no version of that build is ready the user's own runs without
// site proofs.
it.effect(
  "while no version of Arroxy's yt-dlp build is ready, its failure stays on the core's record beside the user's own yt-dlp's notice, with its Retry and needing no person, and once an older version with the site-proof provider is, only the user's own's",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const b = yield* Effect.promise(() => archive());
      const damaged = Buffer.from(b.bytes);
      damaged[50] = (damaged[50] ?? 0) ^ 0xff;
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      srv.routes.set("/v2.tar.br", serve(damaged)); // every check fails
      // The archive's library stands in for the site-proof provider's file.
      const withProof = (url: string, x: { bytes: Uint8Array; sha256: string }): Build => ({
        ...build(url, x),
        files: { "yt-dlp": "bin/yt-dlp_linux", "site-proof": "lib/libpython.so" },
      });
      const v1 = { version: "1", build: withProof(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: withProof(`${srv.url}/v2.tar.br`, b) };
      const keyQueue = yield* Queue.unbounded<string>();
      const attempted = Effect.gen(function* () {
        while ((yield* Queue.take(keyQueue)) !== toolKey("yt-dlp"));
      });
      // Host over a data folder, as the daemon makes it, on a list of `versions`.
      const hostOn = (data: string, versions: Parameters<typeof listOf>[1]) =>
        Effect.gen(function* () {
          const db = yield* openFresh(data);
          if (db._tag !== "open") return yield* Effect.die(db.failure);
          return makeHost(
            (k) => Queue.offer(keyQueue, k),
            {
              sql: db.sql,
              tools: {
                folder: path.join(data, "tools"),
                builtIn: signed(listOf(1, versions)),
                publicKey: keys.publicKey,
                platform: "linux-x64",
              },
              routeTo: () => Effect.succeed({ _tag: "direct" }),
              wanted: () => Effect.succeed(true),
              stamp: Effect.succeed(0),
            },
            { mounts: fixedMounts },
          );
        });
      const folder = () =>
        Effect.acquireRelease(Effect.sync(tmp), (d) =>
          Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
        );
      const day = 86_400 * S;
      const failFive = (host: Effect.Success<ReturnType<typeof hostOn>>) =>
        Effect.gen(function* () {
          for (let i = 1; i <= 5; i++) {
            yield* host.ensureTool("yt-dlp", i * day);
            yield* attempted;
            yield* TestClock.adjust("1 day");
          }
        });
      const own = path.join(tmp(), "yt-dlp");
      fs.writeFileSync(own, "yt-dlp", { mode: 0o755 });
      const failed = { code: "tool_check_failed", tool: "yt-dlp", fix: { retryTool: "yt-dlp" } };

      // Only version 2 listed, and it fails.
      const alone = yield* hostOn(yield* folder(), [v2]);
      yield* failFive(alone);
      expect(yield* alone.notices("none")).toMatchObject([{ ...failed, needsPerson: true }]);
      yield* alone.useSettings({ ownTools: { "yt-dlp": own } });
      const notices = yield* alone.notices("none");
      expect(notices).toMatchObject([failed, { code: "own_tool", tool: "yt-dlp" }]);
      expect(notices[0]).not.toHaveProperty("needsPerson");

      // Version 1 set up first, then a list naming version 2 too, which fails.
      const data = yield* folder();
      const first = yield* hostOn(data, [v1]);
      while ((yield* first.ensureTool("yt-dlp", 0))._tag !== "ready") yield* attempted;
      const later = yield* hostOn(data, [v2, v1]);
      yield* failFive(later);
      expect(yield* later.notices("none")).toMatchObject([failed]);
      yield* later.useSettings({ ownTools: { "yt-dlp": own } });
      yield* later.ensureTool("yt-dlp", 6 * day);
      expect(yield* later.notices("none")).toMatchObject([{ code: "own_tool", tool: "yt-dlp" }]);
    }).pipe(Effect.scoped),
);

const scratch = Effect.acquireRelease(Effect.sync(tmp), (d) =>
  Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
);

// The user's own yt-dlp, a file of its own folder.
const ownYtdlp = Effect.map(scratch, (d) => {
  const own = path.join(d, "yt-dlp");
  fs.writeFileSync(own, "yt-dlp", { mode: 0o755 });
  return own;
});
// An own yt-dlp runs with the site-proof provider of Arroxy's build
// as it stands on disk.  A Host on `data`, as the daemon makes it, listing
// yt-dlp `versions`, each with a site-proof provider (the archive's library
// stands in for its file), for the user's own yt-dlp `own`; `attempted`
// waits until a setup of yt-dlp moved.
const ownYtdlpHost = (
  data: string,
  own: string,
  versions: ReadonlyArray<readonly [string, string, { bytes: Uint8Array; sha256: string }]>,
  options: Parameters<typeof makeHost>[2] = {},
) =>
  Effect.gen(function* () {
    const db = yield* openFresh(data);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const keyQueue = yield* Queue.unbounded<string>();
    const host = makeHost(
      (k) => Queue.offer(keyQueue, k),
      {
        sql: db.sql,
        tools: {
          folder: path.join(data, "tools"),
          builtIn: signed(
            listOf(
              1,
              versions.map(([version, url, a]) => ({
                version,
                build: {
                  ...build(url, a),
                  files: {
                    "yt-dlp": "bin/yt-dlp_linux",
                    "site-proof": "lib/libpython.so",
                    "ca-certificates": "lib/certifi/cacert.pem",
                  },
                },
              })),
            ),
          ),
          publicKey: keys.publicKey,
          platform: "linux-x64",
        },
        routeTo: () => Effect.succeed({ _tag: "direct" }),
        wanted: () => Effect.succeed(true),
        stamp: Effect.succeed(0),
      },
      { mounts: fixedMounts, systemRoots: undefined, ...options },
    );
    const attempted = Effect.gen(function* () {
      while ((yield* Queue.take(keyQueue)) !== toolKey("yt-dlp"));
    });
    // The site-proof file the own yt-dlp runs with, set by `ownTools` only,
    // and with it the build's certificate authorities, for its FFmpeg.
    const proof = Effect.map(
      Effect.suspend(() => host.ensureTool("yt-dlp", 0)),
      (r) => {
        expect(r).toMatchObject({ _tag: "ready", ref: { files: { "yt-dlp": own } } });
        // The build's authorities while it lends them, with its site-proof
        // provider, else the OS's file, where there is one.
        const roots = r._tag === "ready" ? r.ref.files["ca-certificates"] : undefined;
        const proof = r._tag === "ready" ? r.ref.files["site-proof"] : undefined;
        expect(roots).toEqual(
          proof === undefined
            ? options.systemRoots
            : expect.stringMatching(/lib[\\/]certifi[\\/]cacert\.pem$/),
        );
        return r._tag === "ready" ? r.ref.files["site-proof"] : undefined;
      },
    );
    // Arroxy's own build, set up before the own yt-dlp is set.
    const setUp = Effect.gen(function* () {
      while ((yield* host.ensureTool("yt-dlp", 0))._tag !== "ready") yield* attempted;
      yield* host.useSettings({ ownTools: { "yt-dlp": own } });
    });
    return { host, attempted, proof, setUp };
  });
it.effect(
  "an own yt-dlp never runs with a site-proof provider whose file is gone: Arroxy's build is set up again, and the own yt-dlp borrows the new file once it is ready",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      const system = path.join(yield* scratch, "cert.pem");
      fs.writeFileSync(system, "-----BEGIN CERTIFICATE-----\n");
      const { attempted, proof, setUp } = yield* ownYtdlpHost(
        yield* scratch,
        yield* ownYtdlp,
        [["1", `${srv.url}/v1.tar.br`, a]],
        { systemRoots: system },
      );
      yield* setUp;
      const borrowed = yield* proof;
      expect(borrowed).toBeDefined();
      fs.rmSync(borrowed!); // as antivirus removes it at rest

      expect(yield* proof).toBeUndefined();
      let again: string | undefined;
      while ((again = yield* proof) === undefined) yield* attempted;
      expect(fs.existsSync(again)).toBe(true);
    }).pipe(Effect.scoped),
);

// An HTTP proxy, forwarding a request for an absolute URL, as undici sends
// one for an http:// file, on a port picked before it listens, so a route
// can name it while nothing listens there.
const proxyOn = (port: number) =>
  Effect.acquireRelease(
    Effect.callback<net.Server>((resume) => {
      const s = http.createServer((req, res) => {
        const up = http.request(
          req.url ?? "",
          { method: req.method, headers: req.headers },
          (r) => {
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          },
        );
        up.on("error", () => res.destroy());
        req.pipe(up);
      });
      s.listen(port, "127.0.0.1", () => resume(Effect.succeed(s)));
    }),
    (s) => Effect.sync(() => s.close()),
  );
const freePort = Effect.callback<number>((resume) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => {
    const port = (s.address() as AddressInfo).port;
    s.close(() => resume(Effect.succeed(port)));
  });
});

// A setup on a proxy that takes no connection holds its step
// `route_down`, spending no try, and starts at once when the proxy answers,
// past the 30 s recheck, with no backoff to wait out.
it.effect(
  "holds a setup on a dead proxy route_down, spending no try, until the proxy answers",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const { tools, key, route } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      const port = yield* freePort;
      route.now = { _tag: "proxy", url: `http://127.0.0.1:${port}` };
      expect(tag(yield* tools.ensureTool("yt-dlp", 0))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject({
        _tag: "hold",
        hold: { code: "route_down", params: { route: "http_proxy" }, tryNow: false },
      });
      // Back, and the file fails: the first try's backoff, as none was spent.
      yield* proxyOn(port);
      srv.routes.set("/y.tar.br", (_, res) => void res.writeHead(500).end());
      yield* TestClock.adjust("30 seconds");
      expect(tag(yield* tools.ensureTool("yt-dlp", 30 * S))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(yield* tools.ensureTool("yt-dlp", 30 * S + 1)).toMatchObject({
        _tag: "hold",
        hold: { code: "tool_retry", until: 35 * S },
      });
      srv.routes.set("/y.tar.br", serve(a.bytes));
      yield* TestClock.adjust("5 seconds");
      expect(tag(yield* tools.ensureTool("yt-dlp", 35 * S))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 35 * S + 1))).toBe("ready");
    }),
);

// Bug: the proxy's own word on a wrong password read as the tool's server
// failing, and each try, those Arroxy makes by itself too, sent it again,
// which locks the account at some proxies.
it.effect(
  "a tool's download through a proxy that refuses the password waits for a person, and no setup sends it again meanwhile",
  () =>
    Effect.gen(function* () {
      const a = yield* Effect.promise(() => archive());
      const { tools, key, route, readsKnown } = yield* setup(
        listOf(1, [{ version: "1", build: build("https://127.0.0.1:1/y.tar.br", a) }]),
      );
      let sent = 0;
      const port = yield* Effect.acquireRelease(
        Effect.callback<net.Server>((resume) => {
          const s = net.createServer((socket) =>
            socket.once("data", () => {
              sent++;
              socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
            }),
          );
          s.listen(0, "127.0.0.1", () => resume(Effect.succeed(s)));
        }),
        (s) => Effect.sync(() => s.close()),
      ).pipe(Effect.map((s) => (s.address() as AddressInfo).port));
      route.now = { _tag: "proxy", url: `http://me:pw@127.0.0.1:${port}` };
      expect(tag(yield* tools.ensureTool("yt-dlp", 0))).toBe("tool_setup");
      yield* key("yt-dlp");
      const refused = { _tag: "hold", hold: { code: "proxy_refused", until: 3600 * S } };
      expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject(refused);
      const before = sent;
      yield* Queue.clear(readsKnown);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* tools.setUpAhead(["yt-dlp"]);
          yield* tools.start;
          // One step for each read, so the clock stays within the refusal's hour
          // however slow the disk that each setup looks at first.
          for (let n = 0; n < 4; n++) {
            yield* Queue.take(readsKnown);
            yield* TestClock.adjust("30 seconds");
          }
        }),
      );
      expect(yield* tools.ensureTool("yt-dlp", 600 * S)).toMatchObject(refused);
      expect(sent).toBe(before);
    }),
);

// The computer's proxy before the OS has answered, an address no request
// can go out on, holds a setup as a dead proxy does: its requests never go
// out direct instead.
it.effect(
  "holds a setup on the computer's proxy before the OS answered, as that proxy down, sending nothing",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const asked: Array<string> = [];
      srv.routes.set("/y.tar.br", (req, res) => {
        asked.push(req.url ?? "");
        serve(a.bytes)(req, res);
      });
      const { tools, route } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      route.now = { _tag: "proxy", url: "", computer: true };
      expect(yield* tools.ensureTool("yt-dlp", 0)).toMatchObject({
        _tag: "hold",
        hold: { code: "system_proxy_down", tryNow: false },
      });
      yield* TestClock.adjust("30 seconds");
      expect(yield* tools.ensureTool("yt-dlp", 30 * S)).toMatchObject({
        _tag: "hold",
        hold: { code: "system_proxy_down" },
      });
      expect(asked).toEqual([]);
    }),
);

// Bug: a route that changed in the moment between a setup's start and its
// first step stopped it before it could say so, and the tool stood at
// 0 bytes until a restart.
it.effect("sets a tool up when the route changes just as its setup starts", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    let change = () => {};
    const { tools, key } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      { onChange: () => change() },
    );
    const changed = yield* Deferred.make<void>();
    change = () => {
      if (tools.progress("yt-dlp") === undefined) return;
      change = () => {};
      Effect.runFork(Effect.andThen(tools.routeChanged, Deferred.succeed(changed, undefined)));
    };
    expect(tag(yield* tools.ensureTool("yt-dlp", 0))).toBe("tool_setup");
    yield* Deferred.await(changed);
    expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_setup");
    yield* key("yt-dlp");
    yield* key("yt-dlp");
    expect(tag(yield* tools.ensureTool("yt-dlp", 2))).toBe("ready");
  }),
);

// Only another route ends the wait on a proxy no request can go out on.
it.effect("fetches the manifest once a proxy Arroxy can't use gives way to another route", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const s = signed({ ...listOf(6, []), refused: ["example\\.org/drm/"] });
    srv.routes.set("/manifest.json", serve(s.list));
    srv.routes.set("/manifest.json.sig", serve(s.signature));
    const { tools, changes, route } = yield* setup(listOf(5, []), { host: srv.url });
    route.now = { _tag: "proxy", url: "socks4://127.0.0.1:1080" };
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* tools.start;
        yield* TestClock.adjust("30 seconds");
        expect(srv.seen).toEqual([]);
        route.now = { _tag: "direct" };
        yield* tools.routeChanged;
        yield* TestClock.adjust("30 seconds");
        while (!tools.refuses("https://example.org/drm/1")) yield* Queue.take(changes);
      }),
    );
  }),
);

// The manifest's own fetch, cut off by a dead proxy, is made again
// once the proxy answers, not a day later, so a refusal still reaches the
// install within a day.
it.effect("fetches the manifest a dead proxy cut off once the proxy answers", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const s = signed({ ...listOf(6, []), refused: ["example\\.org/drm/"] });
    const down = (_: http.IncomingMessage, res: http.ServerResponse) =>
      void res.writeHead(503).end();
    srv.routes.set("/manifest.json", down);
    srv.routes.set("/manifest.json.sig", down);
    const { tools, changes, route } = yield* setup(listOf(5, []), {
      host: srv.url,
    });
    const port = yield* freePort;
    route.now = { _tag: "proxy", url: `http://127.0.0.1:${port}` };
    expect(yield* tools.refreshList).toEqual({ routeDownUntil: 30 * S });
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* tools.start;
        yield* proxyOn(port);
        srv.routes.set("/manifest.json", serve(s.list));
        srv.routes.set("/manifest.json.sig", serve(s.signature));
        expect(tools.refuses("https://example.org/drm/1")).toBe(false);
        yield* TestClock.adjust("30 seconds");
        while (!tools.refuses("https://example.org/drm/1")) yield* Queue.take(changes);
      }),
    );
  }),
);

it.effect(
  "at start, deletes unpacks cut short, versions nothing runs and partials no list names",
  () =>
    Effect.gen(function* () {
      const a = yield* Effect.promise(() => archive());
      const b = yield* Effect.promise(() => archive());
      const v3 = { version: "3", build: build("https://example.test/3", a) };
      const v2 = { version: "2", build: build("https://example.test/2", b) };
      const v1 = { version: "1", build: build("https://example.test/1", b) };
      const { tools, folder } = yield* setup(listOf(1, [v3, v2, v1]));
      const make = (...p: Array<string>) =>
        fs.mkdirSync(path.join(folder, ...p), { recursive: true });
      make(".tmp-yt-dlp-abc");
      // Installed as an unpack leaves a version: its file, and the size and
      // mtime of each in the version's manifest.
      const install = (v: string) => {
        make("yt-dlp", v, "bin");
        const program = path.join(folder, "yt-dlp", v, "bin", "yt-dlp_linux");
        fs.writeFileSync(program, "program");
        const st = fs.statSync(program);
        fs.writeFileSync(
          path.join(folder, "yt-dlp", v, ".arroxy-files.json"),
          JSON.stringify({ "bin/yt-dlp_linux": { size: st.size, mtimeMs: st.mtimeMs } }),
        );
        return program;
      };
      for (const v of ["3", "2", "1", "0"]) install(v);
      // The newest is broken: the older one that works is what runs meanwhile.
      fs.appendFileSync(path.join(folder, "yt-dlp", "3", "bin", "yt-dlp_linux"), " changed");
      make("gallery-dl", "9");
      make(".partial");
      fs.writeFileSync(path.join(folder, ".partial", a.sha256), "part");
      fs.writeFileSync(path.join(folder, ".partial", "f".repeat(64)), "part");
      yield* Effect.scoped(tools.start);
      expect(fs.readdirSync(folder).sort()).toEqual([".partial", "gallery-dl", "yt-dlp"]);
      expect(fs.readdirSync(path.join(folder, "yt-dlp")).sort()).toEqual(["2", "3"]);
      expect(tools.tools()).toEqual([
        { tool: "yt-dlp", version: "2", newest: "3", state: "ready" },
      ]);
      expect(fs.readdirSync(path.join(folder, "gallery-dl"))).toEqual([]);
      expect(fs.readdirSync(path.join(folder, ".partial"))).toEqual([a.sha256]);
    }),
);

// On Windows a process a crash left, or antivirus, holds a file open past the
// delete's own retries, and may at every start.
it.effect(
  "starts though an old version, an unpack cut short and a partial can't be deleted, deletes the rest, and deletes those at the next start",
  () =>
    Effect.gen(function* () {
      const a = yield* Effect.promise(() => archive());
      const { tools, folder } = yield* setup(
        listOf(1, [{ version: "2", build: build("https://example.test/2", a) }]),
      );
      const stale = [
        ".tmp-yt-dlp-abc",
        path.join("yt-dlp", "0"),
        path.join("yt-dlp", "1"),
        path.join(".partial", "f".repeat(64)),
      ];
      for (const s of stale) fs.mkdirSync(path.join(folder, s), { recursive: true });
      const held = stale.filter((s) => s !== path.join("yt-dlp", "1"));
      yield* refuseNextDelete(...held.map((s) => path.join(folder, s)));
      const left = () => stale.filter((s) => fs.existsSync(path.join(folder, s)));
      yield* Effect.scoped(tools.start);
      expect(left()).toEqual(held);
      yield* Effect.scoped(tools.start);
      expect(left()).toEqual([]);
    }),
);

// A download may run for hours on the version it started with.
it.effect(
  "once a newer version works, the old one is deleted, one a download still runs from only after that ends",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const v = (version: string) => ({ version, build: build(`${srv.url}/y.tar.br`, a) });
      const t = yield* setup(listOf(1, [v("1")]), { host: srv.url });
      yield* startServing(srv, t, listOf(1, [v("1")]));
      // The version a step runs from now on, once the one before is set up.
      const ready = Effect.gen(function* () {
        for (;;) {
          const r = yield* t.tools.ensureTool("yt-dlp", 0);
          if (r._tag === "ready") return r.ref;
          yield* t.key("yt-dlp");
        }
      });
      const there = () => fs.readdirSync(path.join(t.folder, "yt-dlp")).sort();
      const lists = (sequence: number, ...vs: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          publishList(srv, listOf(sequence, vs.map(v)));
          expect(yield* t.tools.refreshList).toBe("newer");
        });
      const old = yield* ready;
      const download = yield* Scope.make();
      yield* Scope.provide(t.tools.inUse([old]), download);
      yield* lists(2, "2", "1");
      yield* ready;
      yield* TestClock.adjust("2 minutes");
      // Behind the look at what may go, which has its turn first.
      expect((yield* ready).version).toBe("2");
      expect(there()).toEqual(["1", "2"]);
      const gone = yield* deleted(path.join(t.folder, "yt-dlp", "1"));
      yield* Scope.close(download, Exit.void);
      yield* TestClock.adjust("2 minutes");
      yield* gone;
      expect(there()).toEqual(["2"]);
      // One nothing runs goes too, however long after its list the newer one
      // is set up; and so does the newer one once a list takes it back.
      const next = yield* deleted(path.join(t.folder, "yt-dlp", "2"));
      yield* t.tools.allowUnasked(false);
      yield* lists(3, "3", "2");
      yield* TestClock.adjust("2 minutes");
      expect((yield* ready).version).toBe("3");
      yield* TestClock.adjust("2 minutes");
      yield* next;
      expect(there()).toEqual(["3"]);
      fs.cpSync(path.join(t.folder, "yt-dlp", "3"), path.join(t.folder, "yt-dlp", "2"), {
        recursive: true,
        preserveTimestamps: true,
      });
      const back = yield* deleted(path.join(t.folder, "yt-dlp", "3"));
      yield* lists(4, "2");
      yield* TestClock.adjust("2 minutes");
      yield* back;
      expect((yield* ready).version).toBe("2");
    }),
);

// Bug: each try fetched the whole archive again, and the fifth said it was
// damaged.
it.effect(
  "a tool there is no room for says how much is missing, isn't fetched while it can't fit, leaves nothing on the full drive, and is set up once that much is free",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const size = a.bytes.length;
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const { tools, key, folder } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      const real = { ...toolOps };
      yield* Effect.addFinalizer(() => Effect.sync(() => void Object.assign(toolOps, real)));
      let free = size;
      toolOps.room = () => Effect.sync(() => free);
      toolOps.unpack = () =>
        Promise.reject(
          Object.assign(new Error("ENOSPC: no space left on device, write"), {
            code: "ENOSPC",
            syscall: "write",
          }),
        );
      let at = 0;
      // One try, up to when the next may come: how much its notice says is missing.
      const lacks = Effect.gen(function* () {
        expect(tag(yield* tools.ensureTool("yt-dlp", at))).toBe("tool_setup");
        yield* key("yt-dlp");
        const r = yield* tools.ensureTool("yt-dlp", at);
        expect(tag(r)).toBe("tool_retry");
        const notices = yield* tools.notices;
        expect(notices).toMatchObject([
          { code: "tool_no_room", params: { tool: "yt-dlp", path: folder }, needsPerson: true },
        ]);
        expect(fs.readdirSync(path.join(folder, ".partial"))).toEqual([]);
        const until = r._tag === "hold" ? (r.hold.until ?? 0) : 0;
        yield* TestClock.adjust(`${(until - at) / S} seconds`);
        at = until;
        return Number(notices[0]?.params["missing"]);
      });
      // Not even twice the archive, the least any takes: not fetched at all.
      free = Math.floor(1.5 * size);
      expect(yield* lacks).toBe(2 * size - free);
      expect(srv.seen).toEqual([]);
      // Enough for that, but not for what it holds: fetched once, however many
      // tries come after.
      free = 2 * size;
      const missing = yield* lacks;
      for (let i = 0; i < 5; i++) expect(yield* lacks).toBe(missing);
      expect(srv.seen).toHaveLength(1);
      // Freed as the notice says.
      free += missing;
      toolOps.unpack = real.unpack;
      yield* tools.ensureTool("yt-dlp", at);
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", at))).toBe("ready");
      expect(yield* tools.notices).toEqual([]);
      expect(srv.seen).toHaveLength(2);
    }),
);

// The encoders' warm-up runs FFmpeg only once it is set up, through this look.
it.effect(
  "a look for a tool's ready version starts no setup, gives no older version while the newest isn't ready, and finds files removed at rest; which version is set up is told without checking its files again",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      srv.routes.set("/v2.tar.br", serve(a.bytes));
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, a) };
      const t = yield* setup(listOf(5, [v1]), { host: srv.url });
      const { tools, key, want } = t;
      const fetched = () => srv.seen.filter((r) => r.path.endsWith(".tar.br")).length;
      want.yes = false;
      yield* tools.allowUnasked(false);
      yield* tools.setUpAhead(["yt-dlp"]);
      yield* startServing(srv, t, listOf(5, [v1]));
      expect(yield* tools.ready("yt-dlp")).toBeUndefined();
      expect(fetched()).toBe(0);
      yield* tools.allowUnasked(true);
      while (tools.tools()[0]?.state !== "ready") yield* key("yt-dlp");
      expect((yield* tools.ready("yt-dlp"))?.version).toBe("1");
      // A newer version, held while Host may not download unasked.
      yield* tools.allowUnasked(false);
      publishList(srv, listOf(6, [v2, v1]));
      expect(yield* tools.refreshList).toBe("newer");
      expect(yield* tools.ready("yt-dlp")).toBeUndefined();
      expect(yield* tools.versionSetUp("yt-dlp")).toBeUndefined();
      yield* tools.allowUnasked(true);
      while (tools.tools()[0]?.version !== "2" || tools.tools()[0]?.state !== "ready")
        yield* key("yt-dlp");
      expect((yield* tools.ready("yt-dlp"))?.version).toBe("2");
      fs.rmSync(path.join(t.folder, "yt-dlp", "2", "bin", "yt-dlp_linux"));
      expect(yield* tools.versionSetUp("yt-dlp")).toBe("2");
      expect(yield* tools.ready("yt-dlp")).toBeUndefined();
      expect(yield* tools.versionSetUp("yt-dlp")).toBeUndefined();
      expect(fetched()).toBe(2);
    }),
);

// While the queue is paused, Host downloads nothing no step waits for.
it.effect(
  "holds a tool's update while Host may not download unasked, stopping one under way and keeping what it fetched, and takes it once allowed",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const release = yield* Deferred.make<void>();
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      // Its first request sends 100 bytes, then 100 more once released.
      let first = true;
      srv.routes.set("/v2.tar.br", (req, res) => {
        if (!first) return serve(a.bytes)(req, res);
        first = false;
        res.writeHead(200, { "content-length": a.bytes.length });
        res.write(a.bytes.subarray(0, 100));
        Effect.runFork(
          Effect.andThen(
            Deferred.await(release),
            Effect.sync(() => void res.write(a.bytes.subarray(100, 200))),
          ),
        );
      });
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, a) };
      const t = yield* setup(listOf(5, [v1]), { host: srv.url });
      const { tools, key, changes, want, folder } = t;
      yield* tools.setUpAhead(["yt-dlp"]);
      yield* startServing(srv, t, listOf(5, [v1]));
      while (tools.tools()[0]?.state !== "ready") yield* key("yt-dlp");
      want.yes = false;
      const asked = () => srv.seen.filter((r) => r.path === "/v2.tar.br").map((r) => r.range);
      // Held: a list naming a newer version fetches nothing.
      yield* tools.allowUnasked(false);
      publishList(srv, listOf(6, [v2, v1]));
      expect(yield* tools.refreshList).toBe("newer");
      expect(asked()).toEqual([]);
      expect(tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "update_held" },
      ]);
      // Allowed, it starts; held again, it stops at its next chunk.
      yield* tools.allowUnasked(true);
      while (((tools.tools()[0]?.progress?.done ?? 0) as number) < 100) yield* Queue.take(changes);
      yield* tools.allowUnasked(false);
      yield* Deferred.succeed(release, undefined);
      yield* key("yt-dlp");
      expect(tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "update_held" },
      ]);
      expect(fs.statSync(path.join(folder, ".partial", a.sha256)).size).toBe(100);
      // Allowed again, it resumes from what it fetched.
      yield* tools.allowUnasked(true);
      yield* key("yt-dlp");
      expect(tools.tools()).toEqual([{ tool: "yt-dlp", version: "2", state: "ready" }]);
      expect(asked()).toEqual([undefined, "bytes=100-"]);
    }),
);

// Antivirus quarantined a tool while nothing was queued; the next
// download found it gone, and nobody was told until then.
it.effect(
  "sets up again a tool found broken at rest with no step asking, and tells it blocked, needing a person, when it breaks again within a day, with its tools folder to show",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const t = yield* setup(listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]));
      const program = path.join(t.folder, "yt-dlp", "1", "bin", "yt-dlp_linux");
      yield* t.tools.setUpAhead(["yt-dlp"]);
      yield* t.tools.start;
      while (t.tools.tools()[0]?.state !== "ready") yield* t.key("yt-dlp");
      fs.rmSync(program);
      // Whatever runs Host's setup ahead next, here Resume after a pause.
      yield* t.tools.allowUnasked(false);
      yield* t.tools.allowUnasked(true);
      while (!fs.existsSync(program)) yield* t.key("yt-dlp");
      fs.rmSync(program);
      yield* t.tools.allowUnasked(false);
      yield* t.tools.allowUnasked(true);
      expect(yield* t.tools.notices).toEqual([
        {
          id: "tool_blocked:yt-dlp",
          code: "tool_blocked",
          params: { tool: "yt-dlp", version: "1", path: t.folder },
          tool: "yt-dlp",
          at: 0,
          needsPerson: true,
          fix: { retryTool: "yt-dlp" },
          show: t.folder,
        },
      ]);
    }),
);

it.effect(
  "holds no_connection and shows the tool offline while its download gets no answer, from its second failed try on tells it one Arroxy can't set up, between tries too, in a notice that needs no person, then sets it up once one comes",
  () =>
    Effect.gen(function* () {
      const a = yield* Effect.promise(() => archive());
      const port = yield* freePort; // nothing listens there
      // `localhost`, which may name two addresses, each tried in turn: their
      // error tells why only in its code.
      const { tools, key } = yield* setup(
        listOf(1, [{ version: "1", build: build(`http://localhost:${port}/y.tar.br`, a) }]),
      );
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject({
        _tag: "hold",
        hold: { code: "no_connection", params: { tool: "yt-dlp" }, until: 5 * S, tryNow: true },
      });
      expect(tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "offline" }]);
      // Not on its first failed try, so one passing outage offers no
      // install of the user's own.
      expect(tools.stuck("yt-dlp")).toBe(false);
      expect(yield* tools.notices).toEqual([]);
      yield* TestClock.adjust("5 seconds"); // its backoff ends, no step waiting
      yield* tools.ensureTool("yt-dlp", 2);
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 3))).toBe("no_connection");
      // Arroxy tries again by itself, so its notice needs no person,
      // and tells since when the downloads got none.
      const unreachable = {
        id: "tool_unreachable:yt-dlp",
        code: "tool_unreachable",
        params: { tool: "yt-dlp" },
        tool: "yt-dlp",
        at: 0,
        // A network that blocks its server looks the same: the route may
        // need a VPN or proxy.
        showSetting: "route",
        unanswered: `http://localhost:${port}/y.tar.br`,
      };
      expect(tools.stuck("yt-dlp")).toBe(true);
      expect(yield* tools.notices).toEqual([unreachable]);
      // Between tries too, once its second backoff ends with no step waiting.
      yield* TestClock.adjust("30 seconds");
      expect(tools.stuck("yt-dlp")).toBe(true);
      expect(yield* tools.notices).toEqual([unreachable]);
      // Back online: the archive is served where the list says.
      yield* Effect.acquireRelease(
        Effect.callback<http.Server>((resume) => {
          const s = http.createServer(serve(a.bytes));
          s.listen(port, "127.0.0.1", () => resume(Effect.succeed(s)));
        }),
        (s) => Effect.sync(() => void s.close()),
      );
      expect(tag(yield* tools.ensureTool("yt-dlp", 5 * S))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 5 * S + 1))).toBe("ready");
      expect(tools.stuck("yt-dlp")).toBe(false);
      expect(yield* tools.notices).toEqual([]);
    }),
);

// A host that served other bytes and cut off, as a soft-404 page does,
// leaves a partial whose resume never checks.
it.effect(
  "fetches a build whole again from a host whose resume of another's bytes doesn't check",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const half = Math.floor(a.bytes.length / 2);
      srv.routes.set("/first/y.tar.br", (_req, res) => {
        res.writeHead(200, { "content-length": a.bytes.length });
        res.write(Buffer.alloc(half, 7), () => res.destroy());
      });
      srv.routes.set("/second/y.tar.br", serve(a.bytes));
      const { tools, key } = yield* setup({
        ...listOf(1, [{ version: "1", build: build(`${srv.url}/gone/y.tar.br`, a) }]),
        hosts: [`${srv.url}/first`, `${srv.url}/second`],
      });
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject({ _tag: "ready" });
      expect(srv.seen).toEqual([
        { path: "/gone/y.tar.br" },
        { path: "/first/y.tar.br" },
        { path: "/second/y.tar.br", range: `bytes=${half}-` },
        { path: "/second/y.tar.br" },
      ]);
    }),
);

it.effect(
  "the manifest in force refuses its sites, even expired; a newer one changes them at once, says so, and holds after a restart",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const drm = "https://example.org/drm/film";
      const free = "https://example.org/free/film";
      const built = { ...listOf(5, [], "1970-01-01T00:00:00Z"), refused: ["example\\.org/drm/"] };
      const { tools, folder, refusedChanges } = yield* setup(built, {
        host: srv.url,
      });
      expect(yield* tools.notices).toEqual([
        { id: "manifest_stale", code: "manifest_stale", params: {}, at: 0 },
      ]);
      expect([tools.refuses(drm), tools.refuses(free)]).toEqual([true, false]);
      const publish = (l: Manifest) => {
        const s = signed({ ...l, hosts: [srv.url] });
        srv.routes.set("/manifest.json", serve(s.list));
        srv.routes.set("/manifest.json.sig", serve(s.signature));
      };
      publish({ ...listOf(6, []), refused: ["example\\.org/free/"] });
      expect(yield* tools.refreshList).toBe("newer");
      expect([tools.refuses(drm), tools.refuses(free)]).toEqual([false, true]);
      expect(refusedChanges.n).toBe(1);
      // A newer one that refuses the same sites changes nothing refused.
      publish({ ...listOf(7, []), refused: ["example\\.org/free/"] });
      expect(yield* tools.refreshList).toBe("newer");
      expect(refusedChanges.n).toBe(1);
      // The next start refuses as the newer one does, before any fetch.
      const restarted = makeTools(
        { folder, builtIn: signed(built), publicKey: keys.publicKey, platform: "linux-x64" },
        {
          route: servedRoute(
            makeRoutes(() => Effect.void),
            LOOPBACK,
            Effect.succeed({ _tag: "direct" }),
          ),
          wanted: () => Effect.succeed(true),
          stamp: Effect.succeed(0),
          onKey: () => Effect.void,
        },
      );
      yield* Effect.scoped(restarted.start);
      expect([restarted.refuses(drm), restarted.refuses(free)]).toEqual([false, true]);
    }),
);

// Settings shows what each tool does, and its words come from the clients'
// catalog in every language: one the catalog lacks reads as the core's
// English in all of them.  The JavaScript runtime's name is words too, not
// a brand.
it("every tool the core names has what it does, as the core says it, in the clients' English catalog, and the JavaScript runtime its name", () => {
  const catalog = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, "../../client/src/locales/en.source.json"),
      "utf8",
    ),
  ) as { readonly tool?: Record<string, Record<string, { readonly text: string }>> };
  const words = (tool: string, what: string) => catalog.tool?.[tool]?.[what]?.text;
  expect(Object.keys(toolWords).map((t) => [t, words(t, "about")])).toEqual(
    Object.entries(toolWords).map(([t, w]) => [t, w.about]),
  );
  expect(words("js-runtime", "name")).toBe(toolWords["js-runtime"].name);
});

// Host's tools against a local server serving made-up archives, signed
// with a key the test makes; nothing here runs what it installs.

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Queue } from "effect";
import { TestClock } from "effect/testing";
import type { Route, ToolName } from "@arroxy/engine/values";
import { type Build, encodeList, type Manifest } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { packTarBr } from "@arroxy/manifest/tar";
import { openDatabase } from "../src/db.ts";
import { makeHost } from "../src/host.ts";
import { fixedMounts } from "./mounts.ts";
import { currentRoute, makeRoutes } from "../src/routes.ts";
import { socksProxy } from "./socks.ts";
import { browserReader } from "../src/sites.ts";
import {
  makeTools,
  type Readied,
  type SetupReport,
  toolKey,
  toolOps,
  toolWords,
} from "../src/tools.ts";
import { tempFolder } from "@arroxy/dev/temp";

// A delete Windows refuses while a file is open or Defender scans it
// (EBUSY), made to happen on any OS: `p`'s next delete fails, until the
// test's scope closes.
const refuseNextDelete = (p: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const real = toolOps.remove;
      toolOps.remove = (q) => {
        if (q !== p) return real(q);
        toolOps.remove = real;
        return Effect.fail(
          Object.assign(new Error(`EBUSY: resource busy or locked, rm '${q}'`), { code: "EBUSY" }),
        );
      };
      return real;
    }),
    (real) => Effect.sync(() => void (toolOps.remove = real)),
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
const setup = (list: Manifest, options: { host?: string; data?: string } = {}) =>
  Effect.gen(function* () {
    const { data: given, host, ...more } = options;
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
    const tools = makeTools(
      {
        folder,
        builtIn: signed(host === undefined ? list : { ...list, hosts: [host] }),
        publicKey: keys.publicKey,
        platform: "linux-x64",
        ...more,
      },
      {
        route: currentRoute(
          makeRoutes((k) => Queue.offer(keyQueue, k)),
          Effect.sync(() => route.now),
        ),
        wanted: () => Effect.succeed(want.yes),
        stamp: Effect.sync(() => clock.stamp),
        onKey: (k) => Queue.offer(keyQueue, k),
        onChange: Queue.offer(changes, undefined),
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

// Bug: the backoff compared Try now's stamp with the wall clock, so after
// the clock stepped back a Try now from before the backoff passed it.
it.effect(
  "resumes a cut download by Range after its backoff, which only a newer Try now passes",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      let cut = true;
      srv.routes.set("/y.tar.br", (req, res) => {
        if (!cut) return serve(a.bytes)(req, res);
        cut = false;
        res.writeHead(200, { "content-length": a.bytes.length });
        res.write(a.bytes.subarray(0, 100), () => res.socket?.destroy());
      });
      const { tools, key, clock } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      // The stamp clock runs ahead of the wall clock, which stepped back.
      clock.stamp = 100;
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      const held = yield* tools.ensureTool("yt-dlp", 1);
      expect(held).toMatchObject({
        _tag: "hold",
        hold: { code: "tool_retry", until: 5_000_000, keys: [toolKey("yt-dlp")], tryNow: true },
      });
      expect(tools.tools()).toMatchObject([{ state: "setting_up" }]);
      // A Try now stamped before the backoff began, then one after.
      expect(tag(yield* tools.ensureTool("yt-dlp", 2, 50))).toBe("tool_retry");
      // Writing a Try now moves the stamp clock on.
      clock.stamp = 150;
      expect(tag(yield* tools.ensureTool("yt-dlp", 2, 101))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 3))).toBe("ready");
      expect(srv.seen.map((s) => s.range)).toEqual([undefined, "bytes=100-"]);
    }),
);

// What usage reports send of a setup (reports.ts buckets them).
it.effect(
  "reports a setup that downloads as it starts and as it ends, with its tries and first failure",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      let cut = true;
      srv.routes.set("/y.tar.br", (req, res) => {
        if (!cut) return serve(a.bytes)(req, res);
        cut = false;
        res.writeHead(200, { "content-length": a.bytes.length });
        res.write(a.bytes.subarray(0, 100), () => res.socket?.destroy());
      });
      const one = listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]);
      const { tools, key, reports, data } = yield* setup(one);
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp"); // cut short, backing off
      yield* TestClock.adjust("5 seconds");
      yield* tools.ensureTool("yt-dlp", 5 * S);
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 6 * S))).toBe("ready");
      expect(yield* Queue.take(reports)).toEqual({
        tool: "yt-dlp",
        version: "1",
        kind: "first",
        tries: 1,
        outcome: "started",
        elapsed: 0,
        manifest: "built_in",
      });
      expect(yield* Queue.take(reports)).toMatchObject({
        kind: "first",
        tries: 2,
        outcome: "ok",
        elapsed: 5 * S,
        firstFailure: "network",
        transfer: { bytes: a.bytes.length - 100 },
      });
      // A tool already set up downloads nothing and reports nothing.
      expect(yield* Queue.size(reports)).toBe(0);
      // A newer version, with an older one set up, is an update.
      const b = yield* Effect.promise(() => archive());
      srv.routes.set("/y2.tar.br", serve(b.bytes));
      const next = yield* setup(
        listOf(2, [
          { version: "2", build: build(`${srv.url}/y2.tar.br`, b) },
          { version: "1", build: build(`${srv.url}/y.tar.br`, a) },
        ]),
        { data },
      );
      yield* next.tools.ensureTool("yt-dlp", 7 * S);
      yield* next.key("yt-dlp");
      expect(yield* Queue.take(next.reports)).toMatchObject({ kind: "update", outcome: "started" });
      expect(yield* Queue.take(next.reports)).toMatchObject({
        kind: "update",
        tries: 1,
        outcome: "ok",
      });
    }),
);

it.effect("reports a setup the core stopped in the middle of as quit", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", (_, res) => {
      res.writeHead(200, { "content-length": a.bytes.length });
      res.write(a.bytes.subarray(0, 100));
    });
    const { tools, changes, reports } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* tools.start;
        yield* tools.ensureTool("yt-dlp", 0);
        while (((tools.tools()[0]?.progress?.done ?? 0) as number) < 100)
          yield* Queue.take(changes);
      }),
    );
    expect(yield* Queue.take(reports)).toMatchObject({ outcome: "started" });
    expect(yield* Queue.take(reports)).toMatchObject({ outcome: "quit", tries: 1 });
  }),
);

it.effect(
  "fails a tool after five failed checks in a row, as one Arroxy can't set up, until a person retries it",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const damaged = Buffer.from(a.bytes);
      damaged[50] = (damaged[50] ?? 0) ^ 0xff;
      srv.routes.set("/y.tar.br", serve(damaged));
      const { tools, key } = yield* setup(
        listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
      );
      const day = 86_400_000_000;
      for (let i = 1; i <= 5; i++) {
        expect(tag(yield* tools.ensureTool("yt-dlp", i * day))).toBe("tool_setup");
        expect(tools.stuck("yt-dlp")).toBe(false); // still trying
        yield* key("yt-dlp");
      }
      expect(yield* tools.ensureTool("yt-dlp", 6 * day)).toEqual({
        _tag: "failed",
        failure: { code: "tool_check_failed", params: { tool: "yt-dlp" } },
      });
      expect(tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "failed" }]);
      expect(tools.stuck("yt-dlp")).toBe(true);
      expect(srv.seen.every((s) => s.range === undefined)).toBe(true);
      srv.routes.set("/y.tar.br", serve(a.bytes));
      yield* tools.retryTool("yt-dlp");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 7 * day))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 8 * day))).toBe("ready");
      expect(tools.stuck("yt-dlp")).toBe(false);
    }),
);

it.effect("a route change lifts the backoff and tries again at once", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    const { tools, key } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    yield* tools.ensureTool("yt-dlp", 0);
    yield* key("yt-dlp"); // 404
    expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_retry");
    srv.routes.set("/y.tar.br", serve(a.bytes));
    yield* tools.routeChanged;
    yield* key("yt-dlp");
    expect(tag(yield* tools.ensureTool("yt-dlp", 2))).toBe("tool_setup");
  }),
);

it.effect(
  "fails a tool the list has no build of for this machine, and once downloads may run it, tells it at once as one Arroxy can't set up, saying for BgUtils what can't run without it",
  () =>
    Effect.gen(function* () {
      // yt-dlp and BgUtils built for macOS only; this machine is Linux.
      const macOnly = (file: string, name: string) => ({
        versions: [
          {
            version: "1",
            platforms: {
              "darwin-arm64": {
                url: "https://example.test/1",
                sha256: "0".repeat(64),
                size: 1,
                files: { [file]: name },
              },
            },
          },
        ],
      });
      const darwinOnly: Manifest = {
        ...listOf(1, []),
        tools: {
          bgutils: macOnly("minter", "minter"),
          "yt-dlp": macOnly("yt-dlp", "yt-dlp_macos"),
        },
      };
      const { tools } = yield* setup(darwinOnly);
      expect(yield* tools.ensureTool("ffmpeg", 0)).toEqual({
        _tag: "failed",
        failure: { code: "no_tool_for_platform", params: { tool: "ffmpeg" } },
      });
      // Told only of a tool the downloads may run, before any step asks, and
      // only then one Arroxy can't set up; one the list doesn't name, as a
      // dev core's list lacks tools, never.
      expect([tools.stuck("yt-dlp"), tools.stuck("ffmpeg")]).toEqual([false, false]);
      expect(yield* tools.notices).toEqual([]);
      yield* tools.setUpAhead(["yt-dlp", "ffmpeg", "bgutils"]);
      expect([tools.stuck("yt-dlp"), tools.stuck("ffmpeg")]).toEqual([true, false]);
      // A user may install their own yt-dlp, and Host says how or why not;
      // never their own BgUtils, so its notice says what fails without it.
      expect(yield* tools.notices).toEqual([
        {
          id: "no_tool_for_platform:bgutils",
          code: "no_tool_for_platform",
          params: { tool: "bgutils" },
          tool: "bgutils",
          at: 0,
          needsPerson: true,
          noInstall: "site_proofs",
        },
        {
          id: "no_tool_for_platform:yt-dlp",
          code: "no_tool_for_platform",
          params: { tool: "yt-dlp" },
          tool: "yt-dlp",
          at: 0,
          needsPerson: true,
        },
      ]);
    }),
);

it.effect(
  "takes only a newer list, and keeps the older tool while the newer can't be fetched",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, a) };
      const { tools, key, folder } = yield* setup(listOf(5, [v1]), {
        host: srv.url,
      });
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      const publish = (s: { list: Uint8Array; signature: Uint8Array }) => {
        srv.routes.set("/manifest.json", serve(s.list));
        srv.routes.set("/manifest.json.sig", serve(s.signature));
      };
      publish(signed(listOf(6, [v2, v1]), generateKeys().privateKey));
      expect(yield* tools.refreshList).toBe("rejected");
      // A refused list passes by itself, with the next one: it needs no one.
      const rejected = (why: string) => ({
        id: "manifest_rejected",
        code: "manifest_rejected",
        params: { why },
        at: expect.any(Number),
      });
      expect(yield* tools.notices).toEqual([rejected("signature")]);
      publish(signed(listOf(4, [v2, v1])));
      expect(yield* tools.refreshList).toBe("older");
      publish(signed(listOf(6, [v2, v1], "1970-01-01T00:00:00Z")));
      expect(yield* tools.refreshList).toBe("expired");
      expect(yield* tools.notices).toEqual([rejected("expired")]);
      publish(signed(listOf(6, [v2, v1])));
      expect(yield* tools.refreshList).toBe("newer");
      expect(yield* tools.notices).toEqual([]);
      expect(fs.readdirSync(folder)).toContain("manifest.signed.json");
      // v2 isn't served: the attempt fails, and v1 keeps answering.
      expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(yield* tools.ensureTool("yt-dlp", 2)).toMatchObject({
        _tag: "ready",
        ref: { version: "1" },
      });
      // v1 runs while v2's download tries again.
      expect(tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "updating" },
      ]);
    }),
);

// Hosts are untrusted, each serving what the signed list names.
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
        "/c/manifest.json",
        "/c/manifest.json.sig",
      ]);
    }),
);

// The first download waited while its tools were set up, and the
// first after a tool update waited for the newer version's fetch.
it.effect(
  "sets up the newest listed version of each tool the downloads may run, at a start but not before it and as a list names it, with no step asking, and leaves any other for a step to ask",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const [v1, v2, v3, v4] = ["1", "2", "3", "4"].map((version) => {
        srv.routes.set(`/v${version}.tar.br`, serve(a.bytes));
        return { version, build: build(`${srv.url}/v${version}.tar.br`, a) };
      });
      const first = yield* setup(listOf(5, [v1!]), { host: srv.url });
      const { tools, key, want, data } = first;
      want.yes = false;
      yield* tools.setUpAhead(["yt-dlp"]);
      // Nothing before start: start's cleanup would delete its unpack.
      expect(tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "missing" }]);
      // Its scope closes before the next start, as a restart's does.
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* startServing(srv, first, listOf(5, [v1!]));
          // Its first setup, with nothing installed, then a newer version
          // while the older one answers.
          while (tools.tools()[0]?.state !== "ready") yield* key("yt-dlp");
          publishList(srv, listOf(6, [v2!, v1!]));
          expect(yield* tools.refreshList).toBe("newer");
          expect(tools.tools()).toMatchObject([
            {
              tool: "yt-dlp",
              version: "1",
              newest: "2",
              state: "updating",
              progress: { unit: "bytes" },
            },
          ]);
          while (tools.tools()[0]?.version !== "2" || tools.tools()[0]?.state !== "ready")
            yield* key("yt-dlp");
          // A tool no download may run waits for a step to ask for it.
          yield* tools.setUpAhead([]);
          publishList(srv, listOf(7, [v3!, v2!]));
          expect(yield* tools.refreshList).toBe("newer");
          expect(tools.tools()).toEqual([
            { tool: "yt-dlp", version: "2", newest: "3", state: "ready" },
          ]);
          expect(fs.existsSync(path.join(first.folder, "yt-dlp", "3"))).toBe(false);
        }),
      );
      // A start whose list names a newer version than it has sets that up.
      const next = yield* setup(listOf(9, [v4!, v3!]), { data });
      next.want.yes = false;
      yield* next.tools.setUpAhead(["yt-dlp"]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* next.tools.start;
          while (next.tools.tools()[0]?.version !== "4" || next.tools.tools()[0]?.state !== "ready")
            yield* next.key("yt-dlp");
        }),
      );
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

it.effect(
  "starts no update once start's scope has closed, when Host allows unasked downloads again",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      srv.routes.set("/v2.tar.br", serve(a.bytes));
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, a) };
      const t = yield* setup(listOf(5, [v1]), { host: srv.url });
      // The downloads may run it, so a newer version would be taken with no step asking.
      yield* t.tools.setUpAhead(["yt-dlp"]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* startServing(srv, t, listOf(5, [v1]));
          while (t.tools.tools()[0]?.state !== "ready") yield* t.key("yt-dlp");
          // A newer list the scope's own downloads can't take yet.
          yield* t.tools.allowUnasked(false);
          publishList(srv, listOf(6, [v2, v1]));
          expect(yield* t.tools.refreshList).toBe("newer");
          expect(t.tools.tools()).toEqual([
            { tool: "yt-dlp", version: "1", newest: "2", state: "update_held" },
          ]);
        }),
      );
      yield* t.tools.allowUnasked(true);
      expect(t.tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "ready" },
      ]);
      expect(fs.existsSync(path.join(t.folder, "yt-dlp", "2"))).toBe(false);
    }),
);

it.effect(
  "reinstalls a tool whose file went missing, and blocks one that goes missing again, naming the tools folder",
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
      fs.rmSync(file);
      expect(tag(yield* tools.ensureTool("yt-dlp", 2))).toBe("tool_setup");
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 3))).toBe("ready");
      fs.rmSync(file);
      // It names the tools folder, which an antivirus exclusion takes, not a
      // version's, which changes on each update.
      expect(yield* tools.ensureTool("yt-dlp", 4)).toEqual({
        _tag: "failed",
        failure: { code: "tool_blocked", params: { tool: "yt-dlp", version: "1", path: folder } },
      });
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

// A tool the downloads may run is set up ahead, so its setup goes on
// whoever started it, here a step's one ask, as the encoders' warm-up
// makes at a start before the setup ahead begins.
it.effect(
  "stops a download no step waits for, keeping what it fetched, unless the downloads may run the tool",
  () =>
    Effect.gen(function* () {
      for (const row of [
        { ahead: [], ends: { tool: "yt-dlp", newest: "1", state: "missing" }, kept: 100 },
        { ahead: ["yt-dlp"], ends: { tool: "yt-dlp", version: "1", state: "ready" } },
      ] as const) {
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
        const { tools, key, changes, want, folder } = yield* setup(
          listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
        );
        want.yes = false;
        yield* tools.setUpAhead(row.ahead);
        yield* tools.ensureTool("yt-dlp", 0);
        // The first chunk, which the asking step's own call lets through.
        while (((tools.tools()[0]?.progress?.done ?? 0) as number) < 100)
          yield* Queue.take(changes);
        yield* Deferred.succeed(release, undefined);
        yield* key("yt-dlp");
        expect(tools.tools()).toEqual([row.ends]);
        if ("kept" in row)
          expect(fs.statSync(path.join(folder, ".partial", a.sha256)).size).toBe(row.kept);
      }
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
    const db = yield* openDatabase(data, 1, () => Effect.void);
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
        route: Effect.succeed({ _tag: "direct" }),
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

// The diagnostics record's setup lines are Host's own reports of each
// setup, as it began and as it ended, with the error a download last met.
it.effect(
  "keeps each tool setup's start and end for diagnostics, with its version and the error its downloads last met",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      // Refused twice, each time differently, then served.
      const refusals = [404, 503];
      srv.routes.set("/y.tar.br", (req, res) => {
        const status = refusals.shift();
        if (status === undefined) return serve(a.bytes)(req, res);
        res.writeHead(status).end();
      });
      const data = yield* Effect.acquireRelease(Effect.sync(tmp), (d) =>
        Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      const db = yield* openDatabase(data, 1, () => Effect.void);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const keyQueue = yield* Queue.unbounded<string>();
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
          route: Effect.succeed({ _tag: "direct" }),
          wanted: () => Effect.succeed(true),
          stamp: Effect.succeed(0),
        },
        { mounts: fixedMounts },
      );
      const attempted = Effect.gen(function* () {
        while ((yield* Queue.take(keyQueue)) !== toolKey("yt-dlp"));
      });
      yield* host.ensureTool("yt-dlp", 0);
      yield* attempted; // refused, backing off
      yield* TestClock.adjust("5 seconds");
      yield* host.ensureTool("yt-dlp", 5 * S);
      yield* attempted; // refused again, backing off longer
      yield* TestClock.adjust("30 seconds");
      yield* host.ensureTool("yt-dlp", 35 * S);
      yield* attempted;
      const { setups } = yield* host.diagnostics;
      expect(setups).toMatchObject([
        { at: 0, tool: "yt-dlp", version: "1", kind: "first", outcome: "started", tries: 1 },
        {
          at: 35 * S,
          tool: "yt-dlp",
          version: "1",
          outcome: "ok",
          tries: 3,
          elapsed: 35 * S,
          error: "HTTP 503",
        },
      ]);
      expect(setups[0]).not.toHaveProperty("error");
    }).pipe(Effect.scoped),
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
          const db = yield* openDatabase(data, 1, () => Effect.void);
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
              route: Effect.succeed({ _tag: "direct" }),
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
    const db = yield* openDatabase(data, 1, () => Effect.void);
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
        route: Effect.succeed({ _tag: "direct" }),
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

// The FFmpeg an own yt-dlp starts for a download checks every connection, and
// with no certificate authorities to check against it refuses them all: the
// build's, lent with the site-proof provider once it is set up, else the OS's,
// where it keeps them in a file.
it.effect(
  "an own yt-dlp that Arroxy's build lends no certificate authorities is lent the OS's file of them, and none where the OS has no such file",
  () =>
    Effect.gen(function* () {
      const data = yield* scratch;
      const own = yield* ownYtdlp;
      const system = path.join(data, "cert.pem");
      fs.writeFileSync(system, "-----BEGIN CERTIFICATE-----\n");
      const lentWith = (systemRoots: string | undefined) =>
        Effect.gen(function* () {
          const { host } = yield* ownYtdlpHost(yield* scratch, own, [], { systemRoots });
          yield* host.useSettings({ ownTools: { "yt-dlp": own } });
          const r = yield* host.ensureTool("yt-dlp", 0);
          expect(r._tag).toBe("ready");
          return r._tag === "ready" ? r.ref.files["ca-certificates"] : undefined;
        });
      expect(yield* lentWith(system)).toBe(system);
      expect(yield* lentWith(path.join(data, "gone.pem"))).toBeUndefined();
      expect(yield* lentWith(data)).toBeUndefined(); // a folder is no file
      expect(yield* lentWith(undefined)).toBeUndefined();
    }).pipe(Effect.scoped),
);

it.effect(
  "while a newer version of Arroxy's yt-dlp build is set up, an own yt-dlp keeps the site-proof provider of the older one on disk",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const b = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      // Version 2's download never answers while the test runs.
      const asked = Promise.withResolvers<void>();
      srv.routes.set("/v2.tar.br", () => asked.resolve());
      const data = yield* scratch;
      const own = yield* ownYtdlp;
      const older = yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* ownYtdlpHost(data, own, [["1", `${srv.url}/v1.tar.br`, a]]);
          yield* first.setUp;
          return yield* first.proof;
        }),
      );
      expect(older).toBeDefined();
      // A core started on a list naming version 2 too.
      const later = yield* ownYtdlpHost(data, own, [
        ["2", `${srv.url}/v2.tar.br`, b],
        ["1", `${srv.url}/v1.tar.br`, a],
      ]);
      yield* later.host.useSettings({ ownTools: { "yt-dlp": own } });
      expect(yield* later.proof).toBe(older);
      yield* Effect.promise(() => asked.promise); // version 2 is being set up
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

// An update no step asked for, cut off by a dead proxy, is set up
// once the proxy answers again, with no step asking for it.
it.effect("sets an update a dead proxy cut off up once the proxy answers", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/v1.tar.br", serve(a.bytes));
    srv.routes.set("/v2.tar.br", serve(a.bytes));
    const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
    const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, a) };
    const first = yield* setup(listOf(1, [v1]));
    yield* first.tools.ensureTool("yt-dlp", 0);
    yield* first.key("yt-dlp");
    expect(tag(yield* first.tools.ensureTool("yt-dlp", 0))).toBe("ready");
    const next = yield* setup(listOf(2, [v2, v1]), { data: first.data });
    next.want.yes = false;
    yield* next.tools.setUpAhead(["yt-dlp"]);
    const port = yield* freePort;
    next.route.now = { _tag: "proxy", url: `http://127.0.0.1:${port}` };
    // Started as the daemon starts it, whose scope stays open.
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* next.tools.start;
        // Each attempt the dead proxy cuts off ends; the older version answers.
        do yield* next.key("yt-dlp");
        while (next.tools.tools()[0]?.state === "updating");
        expect(next.tools.tools()).toEqual([
          { tool: "yt-dlp", version: "1", newest: "2", state: "ready" },
        ]);
        // The older version runs: nothing to tell, no install to offer.
        expect(yield* next.tools.notices).toEqual([]);
        expect(next.tools.stuck("yt-dlp")).toBe(false);
        yield* proxyOn(port);
        yield* TestClock.adjust("30 seconds");
        while (next.tools.tools()[0]?.version !== "2" || next.tools.tools()[0]?.state !== "ready")
          yield* next.key("yt-dlp");
      }),
    );
  }),
);

// A proxy address in a form yt-dlp takes, as a user may type it or old
// Arroxy's settings carry it, sets a tool up through that proxy.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { form: "127.0.0.1:<port>", socks: false },
  { form: "localhost:<port>", socks: false },
  { form: "socks5h://127.0.0.1:<port>", socks: true },
])("sets a tool up through a proxy typed as $form", ({ form, socks }) =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const { tools, key, route } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    // What the proxy was asked for.
    const { port, through } = socks
      ? (({ port, targets }) => ({ port, through: targets }))(yield* socksProxy())
      : yield* Effect.gen(function* () {
          const port = yield* freePort;
          const through: Array<string> = [];
          (yield* proxyOn(port)).on("request", (req: http.IncomingMessage) =>
            through.push(req.url ?? ""),
          );
          return { port, through };
        });
    route.now = { _tag: "proxy", url: form.replace("<port>", String(port)) };
    expect(tag(yield* tools.ensureTool("yt-dlp", 0))).toBe("tool_setup");
    yield* key("yt-dlp");
    expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject({ _tag: "ready" });
    expect(through.length).toBeGreaterThan(0);
  }),
);

// A proxy address an older core saved that no request can go out on
// holds a setup as a dead proxy does, until the setting changes: its
// requests never go out direct instead.
it.effect("holds a setup on a saved proxy address it can't use route_down, sending nothing", () =>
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
    const port = yield* freePort;
    yield* proxyOn(port);
    route.now = { _tag: "proxy", url: `socks4://127.0.0.1:${port}` };
    expect(yield* tools.ensureTool("yt-dlp", 0)).toMatchObject({
      _tag: "hold",
      hold: { code: "route_down", params: { route: "socks_proxy" }, tryNow: false },
    });
    yield* TestClock.adjust("30 seconds");
    expect(yield* tools.ensureTool("yt-dlp", 30 * S)).toMatchObject({
      _tag: "hold",
      hold: { code: "route_down" },
    });
    expect(asked).toEqual([]);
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

// A newer list may add a place where reports ask first; the record
// every client reads changes with it, so the question reaches them.
it.effect(
  "a newer list's consent regions are read once it is in force, and a place it adds tells the record",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const { tools, changes } = yield* setup(listOf(5, []), { host: srv.url });
      // Every newer list tells the record once; one that adds a place, once more.
      const told = Effect.gen(function* () {
        yield* Queue.clear(changes);
        yield* tools.refreshList;
        return (yield* Queue.takeAll(changes)).length;
      });
      publishList(srv, listOf(6, []));
      const plain = yield* told;
      expect(tools.consentRegions()).toEqual([]);
      publishList(srv, { ...listOf(7, []), consentRegions: ["BR"] });
      const adding = yield* told;
      expect(tools.consentRegions()).toEqual(["BR"]);
      expect(adding).toBe(plain + 1);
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

it.effect("fetches the list at start and again each day, and says when it has expired", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const fetched = yield* Queue.unbounded<void>();
    const { tools, changes } = yield* setup(listOf(1, [], "1970-01-01T12:00:00Z"), {
      host: srv.url,
    });
    const s = signed(listOf(1, [], "1970-01-01T12:00:00Z"));
    srv.routes.set("/manifest.json", (req, res) => {
      Queue.offerUnsafe(fetched, undefined);
      serve(s.list)(req, res);
    });
    srv.routes.set("/manifest.json.sig", serve(s.signature));
    yield* tools.start;
    yield* Queue.take(fetched);
    yield* Queue.take(changes); // the fetch's end, after which it waits a day
    expect(yield* tools.notices).toEqual([]);
    yield* TestClock.adjust("1 day");
    yield* Queue.take(fetched);
    // Since the list expired, at noon, not when it was read, a day in.
    expect(yield* tools.notices).toEqual([
      { id: "manifest_stale", code: "manifest_stale", params: {}, at: 43_200 * S },
    ]);
  }),
);

it.effect("backs off when the disk refuses an install, as it does a failed download", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const { tools, key, folder } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    // Where the version's folder goes, a file the install can't make a folder of.
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "yt-dlp"), "in the way");
    yield* tools.ensureTool("yt-dlp", 0);
    yield* key("yt-dlp");
    expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_retry");
  }),
);

// The encoders' warm-up runs FFmpeg only once it is set up, through this look.
it.effect(
  "a look for a tool's ready version starts no setup, gives no older version while the newest isn't ready, and finds files removed at rest",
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
      yield* tools.allowUnasked(true);
      while (tools.tools()[0]?.version !== "2" || tools.tools()[0]?.state !== "ready")
        yield* key("yt-dlp");
      expect((yield* tools.ready("yt-dlp"))?.version).toBe("2");
      fs.rmSync(path.join(t.folder, "yt-dlp", "2", "bin", "yt-dlp_linux"));
      expect(yield* tools.ready("yt-dlp")).toBeUndefined();
      expect(fetched()).toBe(2);
    }),
);

// While the queue is paused, a step still gets the tool it asks for.
it.effect("sets a tool up for a step that asks while Host may not download unasked", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const { tools, key } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    yield* tools.allowUnasked(false);
    expect(tag(yield* tools.ensureTool("yt-dlp", 0))).toBe("tool_setup");
    yield* key("yt-dlp");
    expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("ready");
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

it.effect(
  "keeps answering the older version while the newer has failed, and shows the failure",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const b = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      const damaged = Buffer.from(b.bytes);
      damaged[50] = (damaged[50] ?? 0) ^ 0xff;
      srv.routes.set("/v2.tar.br", serve(damaged)); // every check fails
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, b) };
      const { tools, key } = yield* setup(listOf(5, [v1]), { host: srv.url });
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      const s = signed(listOf(6, [v2, v1]));
      srv.routes.set("/manifest.json", serve(s.list));
      srv.routes.set("/manifest.json.sig", serve(s.signature));
      expect(yield* tools.refreshList).toBe("newer");
      const day = 86_400_000_000;
      for (let i = 1; i <= 5; i++) {
        expect(tag(yield* tools.ensureTool("yt-dlp", i * day))).toBe("tool_setup");
        yield* key("yt-dlp");
      }
      expect(yield* tools.ensureTool("yt-dlp", 6 * day)).toMatchObject({
        _tag: "ready",
        ref: { version: "1" },
      });
      expect(tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "failed" },
      ]);
      // Told on the core's record since it failed, with its fix; as
      // version 1 still works, nobody needs to act on it.
      yield* TestClock.adjust("1 hour");
      expect(yield* tools.notices).toEqual([
        {
          id: "tool_check_failed:yt-dlp",
          code: "tool_check_failed",
          params: { tool: "yt-dlp" },
          tool: "yt-dlp",
          at: 0,
          fix: { retryTool: "yt-dlp" },
        },
      ]);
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

// Bug: on a first start offline, a tool showed only "trying again shortly".
it.effect(
  "a newer version whose download gets no answer, while an older one runs, tells nothing and isn't one Arroxy can't set up",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/v1.tar.br", serve(a.bytes));
      const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, a) };
      const first = yield* setup(listOf(1, [v1]));
      yield* first.tools.ensureTool("yt-dlp", 0);
      yield* first.key("yt-dlp");
      expect(tag(yield* first.tools.ensureTool("yt-dlp", 0))).toBe("ready");
      const port = yield* freePort; // nothing listens there
      const v2 = { version: "2", build: build(`http://localhost:${port}/v2.tar.br`, a) };
      const next = yield* setup(listOf(2, [v2, v1]), { data: first.data });
      // The step waits for the newest, and runs the older once that failed.
      yield* next.tools.ensureTool("yt-dlp", 0);
      yield* next.key("yt-dlp");
      expect(yield* next.tools.ensureTool("yt-dlp", 1)).toMatchObject({
        _tag: "ready",
        ref: { version: "1" },
      });
      // The row says the older one runs while the newest waits for an answer.
      expect(next.tools.tools()).toEqual([
        { tool: "yt-dlp", version: "1", newest: "2", state: "offline" },
      ]);
      expect(yield* next.tools.notices).toEqual([]);
      expect(next.tools.stuck("yt-dlp")).toBe(false);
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

// An answer the download can't use, such as a proxy's swapped
// certificate or a takedown's 404, is no sign of being offline; yet no
// source served the build, which makes the build unreachable.
it.effect(
  "holds tool_retry, not no_connection, while any source answers though none serves its build, and from its second such try tells it one Arroxy can't set up",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      srv.routes.set("/y.tar.br", serve(a.bytes));
      const port = yield* freePort; // nothing listens there
      // Its own url nothing answers at, then TLS spoken to a server that
      // speaks plain HTTP, a host that answers 404, and another nothing
      // answers at.
      const { tools, key } = yield* setup({
        ...listOf(1, [{ version: "1", build: build(`http://localhost:${port}/y.tar.br`, a) }]),
        hosts: [
          srv.url.replace("http:", "https:"),
          `${srv.url}/taken-down`,
          `http://127.0.0.1:${port}`,
        ],
      });
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_retry");
      expect(tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "setting_up" }]);
      expect(yield* tools.notices).toEqual([]);
      yield* TestClock.adjust("5 seconds");
      yield* tools.ensureTool("yt-dlp", 2);
      yield* key("yt-dlp");
      expect(tag(yield* tools.ensureTool("yt-dlp", 3))).toBe("tool_retry");
      expect(yield* tools.notices).toMatchObject([{ code: "tool_unreachable", at: 0 }]);
      expect(tools.stuck("yt-dlp")).toBe(true);
    }),
);

it.effect(
  "fetches a build from each host the list names in turn after its own url, the next resuming what the last one cut",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const half = Math.floor(a.bytes.length / 2);
      // Its own url is gone; the first host cuts it halfway.
      srv.routes.set("/first/y.tar.br", (_req, res) => {
        res.writeHead(200, { "content-length": a.bytes.length });
        res.write(Buffer.from(a.bytes).subarray(0, half), () => res.destroy());
      });
      srv.routes.set("/second/y.tar.br", serve(a.bytes));
      const { tools, key } = yield* setup({
        ...listOf(1, [{ version: "1", build: build(`${srv.url}/gone/y.tar.br`, a) }]),
        hosts: [`${srv.url}/first`, `${srv.url}/second`],
      });
      yield* tools.ensureTool("yt-dlp", 0);
      yield* key("yt-dlp");
      expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject({
        _tag: "ready",
        ref: { version: "1" },
      });
      expect(srv.seen).toEqual([
        { path: "/gone/y.tar.br" },
        { path: "/first/y.tar.br" },
        { path: "/second/y.tar.br", range: `bytes=${half}-` },
      ]);
    }),
);

it.effect(
  "passes a build on from a host that serves other bytes to the next, which fetches it whole, and holds tool_retry, telling nothing unreachable, when other bytes are all a host served",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const other = new Uint8Array(a.bytes.length).fill(7);
      srv.routes.set("/first/y.tar.br", serve(other));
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
        { path: "/second/y.tar.br" },
      ]);
      // Its own url serves other bytes and the only host none.
      const b = yield* Effect.promise(() => archive());
      srv.routes.set("/own/z.tar.br", serve(new Uint8Array(b.bytes.length).fill(7)));
      const next = yield* setup({
        ...listOf(1, [{ version: "1", build: build(`${srv.url}/own/z.tar.br`, b) }]),
        hosts: [`${srv.url}/none`],
      });
      yield* next.tools.ensureTool("yt-dlp", 0);
      yield* next.key("yt-dlp");
      expect(tag(yield* next.tools.ensureTool("yt-dlp", 1))).toBe("tool_retry");
      // A second such try: its build was served, if wrongly, so it isn't
      // told unreachable.
      yield* TestClock.adjust("5 seconds");
      yield* next.tools.ensureTool("yt-dlp", 2);
      yield* next.key("yt-dlp");
      expect(tag(yield* next.tools.ensureTool("yt-dlp", 3))).toBe("tool_retry");
      expect(yield* next.tools.notices).toEqual([]);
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

// A setup a step started, of a tool set up ahead, whose step went (a
// cancel) during its backoff, waited for the next start.
it.effect(
  "sets up again past its backoff a tool set up ahead whose failed setup a step started",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const a = yield* Effect.promise(() => archive());
      const t = yield* setup(listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]));
      yield* t.tools.start;
      // Not served yet: the step's setup fails and backs off.
      yield* t.tools.ensureTool("yt-dlp", 0);
      yield* t.key("yt-dlp");
      yield* t.tools.setUpAhead(["yt-dlp"]);
      expect(t.tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "setting_up" }]);
      srv.routes.set("/y.tar.br", serve(a.bytes));
      yield* TestClock.adjust("5 seconds");
      while (t.tools.tools()[0]?.state !== "ready") yield* t.key("yt-dlp");
    }),
);

// A setup ahead waits for Resume as an update does.
it.effect("holds a first setup no step asked for while Host may not download unasked", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const t = yield* setup(listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]));
    yield* t.tools.allowUnasked(false);
    yield* t.tools.setUpAhead(["yt-dlp"]);
    yield* t.tools.start;
    expect(t.tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "setup_held" }]);
    expect(srv.seen).toEqual([]);
    yield* t.tools.allowUnasked(true);
    while (t.tools.tools()[0]?.state !== "ready") yield* t.key("yt-dlp");
  }),
);

it.effect("counts a newer version's failures from none, whatever the older one's were", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const damaged = async () => {
      const a = await archive();
      const bytes = Buffer.from(a.bytes);
      bytes[50] = (bytes[50] ?? 0) ^ 0xff;
      return { a, bytes };
    };
    const one = yield* Effect.promise(damaged);
    const two = yield* Effect.promise(damaged);
    srv.routes.set("/v1.tar.br", serve(one.bytes));
    srv.routes.set("/v2.tar.br", serve(two.bytes));
    const v1 = { version: "1", build: build(`${srv.url}/v1.tar.br`, one.a) };
    const v2 = { version: "2", build: build(`${srv.url}/v2.tar.br`, two.a) };
    const { tools, key } = yield* setup(listOf(5, [v1]), { host: srv.url });
    const day = 86_400_000_000;
    for (let i = 1; i <= 5; i++) {
      expect(tag(yield* tools.ensureTool("yt-dlp", i * day))).toBe("tool_setup");
      yield* key("yt-dlp");
    }
    expect(tag(yield* tools.ensureTool("yt-dlp", 6 * day))).toBe("failed");
    const s = signed(listOf(6, [v2, v1]));
    srv.routes.set("/manifest.json", serve(s.list));
    srv.routes.set("/manifest.json.sig", serve(s.signature));
    expect(yield* tools.refreshList).toBe("newer");
    expect(tag(yield* tools.ensureTool("yt-dlp", 6 * day))).toBe("tool_setup");
    yield* key("yt-dlp");
    // Its first failed check backs off from the first step of the ladder.
    expect(yield* tools.ensureTool("yt-dlp", 1)).toMatchObject({
      _tag: "hold",
      hold: { code: "tool_retry", until: 5_000_000 },
    });
  }),
);

it.effect("shows a tool missing once its backoff ends with no step asking for it", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    const { tools, key } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    yield* tools.ensureTool("yt-dlp", 0);
    yield* key("yt-dlp"); // 404
    expect(tools.tools()).toMatchObject([{ state: "setting_up" }]);
    yield* TestClock.adjust("5 seconds");
    expect(tools.tools()).toEqual([{ tool: "yt-dlp", newest: "1", state: "missing" }]);
  }),
);

it.effect("reinstalls a tool whose library went missing", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const { tools, key, folder } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    yield* tools.ensureTool("yt-dlp", 0);
    yield* key("yt-dlp");
    fs.rmSync(path.join(folder, "yt-dlp", "1", "lib", "libpython.so"));
    expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_setup");
    yield* key("yt-dlp");
    expect(tag(yield* tools.ensureTool("yt-dlp", 2))).toBe("ready");
  }),
);

it.effect("reinstalls a tool that goes missing again long after its reinstall", () =>
  Effect.gen(function* () {
    const srv = yield* server;
    const a = yield* Effect.promise(() => archive());
    srv.routes.set("/y.tar.br", serve(a.bytes));
    const { tools, key, folder } = yield* setup(
      listOf(1, [{ version: "1", build: build(`${srv.url}/y.tar.br`, a) }]),
    );
    const file = path.join(folder, "yt-dlp", "1", "bin", "yt-dlp_linux");
    yield* tools.ensureTool("yt-dlp", 0);
    yield* key("yt-dlp");
    fs.rmSync(file);
    expect(tag(yield* tools.ensureTool("yt-dlp", 1))).toBe("tool_setup");
    yield* key("yt-dlp");
    expect(tag(yield* tools.ensureTool("yt-dlp", 2))).toBe("ready");
    fs.rmSync(file);
    expect(tag(yield* tools.ensureTool("yt-dlp", 30 * 86_400_000_000))).toBe("tool_setup");
  }),
);

// The manifest in force decides which sites are refused: the build's
// own until a newer one is taken, which changes them at once and says so;
// one past its expiry still refuses, never failing open.
it.effect(
  "the manifest in force gives the downloaders' order, a newer one's change is told as the refused sites' is, and a newer one that orders the same changes nothing",
  () =>
    Effect.gen(function* () {
      const srv = yield* server;
      const order = (anonymous: ReadonlyArray<string>) => ({
        instagram: { item: { anonymous, measured: null } },
      });
      const built = { ...listOf(5, []), orders: order(["yt-dlp"]) };
      const { tools, refusedChanges } = yield* setup(built, { host: srv.url });
      expect(tools.orders()).toEqual(order(["yt-dlp"]));
      const publish = (l: Manifest) => {
        const s = signed({ ...l, hosts: [srv.url] });
        srv.routes.set("/manifest.json", serve(s.list));
        srv.routes.set("/manifest.json.sig", serve(s.signature));
      };
      publish({ ...listOf(6, []), orders: order(["gallery-dl", "yt-dlp"]) });
      expect(yield* tools.refreshList).toBe("newer");
      expect(tools.orders()).toEqual(order(["gallery-dl", "yt-dlp"]));
      expect(refusedChanges.n).toBe(1);
      publish({ ...listOf(7, []), orders: order(["gallery-dl", "yt-dlp"]) });
      expect(yield* tools.refreshList).toBe("newer");
      expect(refusedChanges.n).toBe(1);
      // A newer downloader is told the same way, as what a wait for a
      // sign-in rested on may have changed with it.
      const a = yield* Effect.promise(() => archive());
      publish({
        ...listOf(8, [{ version: "2", build: build(`${srv.url}/y.tar.br`, a) }]),
        orders: order(["gallery-dl", "yt-dlp"]),
      });
      expect(yield* tools.refreshList).toBe("newer");
      expect(refusedChanges.n).toBe(2);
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
          route: currentRoute(
            makeRoutes(() => Effect.void),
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

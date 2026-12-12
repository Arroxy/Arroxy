// What the real-site journeys share: a daemon with the real tools, whose
// requests reach the real sites, driven over the contract as the CLI does.
// They run only by hand (`pnpm real-site`, vitest.real-site.config.ts),
// never in the gate, and only where the real tools may run: the
// arroxy dev sandbox, through scripts/real-site.sh from a Mac.
//
// The daemon sets its tools up from the dev tools cache (@arroxy/dev/tools),
// whose list links each package at the fixture site's host.  Its route is a
// proxy of this file's own that serves those links from the cache and
// passes every other request through to its host unchanged, so the sites
// see this machine's own exit; the direct route goes untested here.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { Effect, type Scope, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import { devToolsCache, unpackDevTool } from "@arroxy/dev/tools";
import { startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

const TOOLS_HOST = "fixture.test";

// ffprobe gives a stream's length as its own field in MP4, and only as a
// `DURATION` tag ("00:00:03.033000000") in Matroska and WebM.
const streamSeconds = (s: Obj): number => {
  if (s["duration"] !== undefined) return Number(s["duration"]);
  const [h, m, sec] = String(s["tags"]?.["DURATION"]).split(":");
  return Number(h) * 3600 + Number(m) * 60 + Number(sec);
};

interface Route {
  readonly url: string;
  readonly tunneled: ReadonlyArray<string>; // each host passed through, in order
  readonly close: () => void;
}
// The proxy: the tools cache at TOOLS_HOST, everything else passed through.
const passThrough = async (cache: string): Promise<Route> => {
  const tunneled: Array<string> = [];
  const tools = http.createServer((req, res) => {
    const name = /^\/tools\/([^/]+)$/.exec(new URL(req.url ?? "", "http://x").pathname)?.[1];
    const file = name === undefined ? undefined : path.join(cache, name);
    if (file === undefined || !fs.existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-length": fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
  });
  const tunnel = (client: net.Socket, head: Buffer, host: string, port: number) => {
    const upstream = net.connect(port, host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.on("close", () => upstream.destroy());
  };
  const proxy = http.createServer((req, res) => {
    const url = new URL(req.url ?? "", "http://invalid");
    const local = url.hostname === TOOLS_HOST;
    if (!local) tunneled.push(url.hostname);
    const upstream = http.request(
      {
        host: local ? "127.0.0.1" : url.hostname,
        port: local ? toolsPort : Number(url.port || 80),
        path: url.pathname + url.search,
        method: req.method,
        headers: req.headers,
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  proxy.on("connect", (req, client: net.Socket, head) => {
    const [host = "", port = "443"] = (req.url ?? "").split(":");
    if (host === TOOLS_HOST) return tunnel(client, head, "127.0.0.1", toolsPort);
    tunneled.push(host);
    tunnel(client, head, host, Number(port));
  });
  const listen = (s: http.Server) =>
    new Promise<number>((resolve) =>
      s.listen(0, "127.0.0.1", () => resolve((s.address() as net.AddressInfo).port)),
    );
  const toolsPort = await listen(tools);
  const proxyPort = await listen(proxy);
  return {
    url: `http://127.0.0.1:${proxyPort}`,
    tunneled,
    close: () => {
      for (const s of [proxy, tools]) {
        s.closeAllConnections();
        s.close();
      }
    },
  };
};

export interface RealSite {
  readonly call: (method: string, payload: unknown) => Effect.Effect<Obj, unknown, never>;
  /**
   * Adds one link into a folder of its own and waits until its task ends or
   * waits on a person; the files are its main output's.  With `withinMs`, a
   * task still running after that long is returned as it stands, for a case
   * to say what it was doing.
   */
  readonly download: (
    url: string,
    choices?: Obj,
    withinMs?: number,
  ) => Effect.Effect<{ readonly record: Obj; readonly files: ReadonlyArray<string> }, unknown>;
  /**
   * Adds one link as `download` does and returns its record once its probe
   * step is done, leaving the task running: for a case about which
   * downloader reads the link, whose files need hosts the dev sandbox's
   * network doesn't allow.
   */
  readonly probed: (url: string, choices?: Obj) => Effect.Effect<Obj, unknown>;
  /**
   * What ffprobe says of a file's streams and length, with the cache's own
   * FFmpeg; each stream also carries its length as `seconds`, whatever the
   * container (NaN when ffprobe gives none).
   */
  readonly probe: (file: string) => {
    readonly streams: ReadonlyArray<Obj>;
    readonly seconds: number;
  };
  /** Each host the route passed a request through to, so far. */
  readonly tunneled: ReadonlyArray<string>;
}

/**
 * A daemon on a data folder of its own, for one test, stopped with its
 * scope: anonymous, or given a store's sign-in, with that cookies.txt as its
 * File source for `site` and its downloads starting signed in.  Its route
 * is the pass-through proxy.
 */
export const realSite = (signIn?: {
  readonly site: string;
  readonly file: string;
}): Effect.Effect<RealSite, never, Scope.Scope> =>
  Effect.gen(function* () {
    const cache = devToolsCache();
    const route = yield* Effect.acquireRelease(
      Effect.promise(() => passThrough(cache)),
      (r) => Effect.sync(r.close),
    );
    const data = tempFolder("data");
    yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const daemon = startDaemon(data, ["--tools", cache]);
        await daemon.next("ready");
        return daemon;
      }),
      (daemon) =>
        Effect.promise(async () => {
          daemon.process.kill("SIGTERM");
          await daemon.exited;
        }),
    );
    const call = (method: string, payload: unknown) =>
      Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
      ) as Effect.Effect<Obj, unknown, never>;
    yield* Effect.orDie(
      call("edit", {
        batch: [
          {
            ref: { _tag: "setting", key: "route" },
            patch: { value: { _tag: "proxy", url: route.url } },
          },
          ...(signIn === undefined
            ? []
            : [
                { ref: { _tag: "setting", key: "cookies_file" }, patch: { value: signIn.file } },
                {
                  ref: { _tag: "signin", site: signIn.site },
                  patch: { mode: "file", use: "always" },
                },
              ]),
        ],
      }),
    );

    // The test's own FFmpeg, from the same package the daemon gets.
    const ffmpeg = yield* Effect.promise(() => unpackDevTool("ffmpeg", tempFolder("ffmpeg")));
    const probe = (file: string) => {
      const out = JSON.parse(
        execFileSync(
          ffmpeg.files["ffprobe"]!,
          ["-v", "error", "-of", "json", "-show_streams", "-show_format", file],
          { env: { PATH: "/usr/bin:/bin", ...ffmpeg.env }, encoding: "utf8" },
        ),
      ) as Obj;
      return {
        streams: (out["streams"] as ReadonlyArray<Obj>).map((s) => ({
          ...s,
          seconds: streamSeconds(s),
        })),
        seconds: Number(out["format"]["duration"]),
      };
    };

    const download = (url: string, choices: Obj = {}, withinMs?: number) =>
      Effect.gen(function* () {
        const added = yield* call("add", {
          inputs: [{ _tag: "link", url }],
          choices: { folder: tempFolder("out"), ...choices },
        });
        const task = added["tasks"][0].ref as Obj;
        const waited = call("wait", { ref: task });
        yield* withinMs === undefined ? waited : Effect.timeoutOption(waited, withinMs);
        const record = yield* call("get", { ref: task });
        const files = (record["outputs"] as ReadonlyArray<Obj>)
          .filter((o) => o["output"] === "media")
          .flatMap((o) => (o["files"] ?? []) as ReadonlyArray<string>);
        return { record, files };
      });

    const probed = (url: string, choices: Obj = {}) =>
      Effect.gen(function* () {
        const added = yield* call("add", {
          inputs: [{ _tag: "link", url }],
          choices: { folder: tempFolder("out"), ...choices },
        });
        const task = added["tasks"][0].ref as Obj;
        const seen = yield* Effect.scoped(
          Effect.flatMap(connect(data, "cli"), (s) =>
            s.watch({ of: task }).pipe(
              Stream.filter((e) => (e as Obj)["_tag"] === "record"),
              Stream.map((e) => (e as Obj)["record"] as Obj),
              Stream.filter((r) =>
                ((r["steps"] ?? []) as ReadonlyArray<Obj>).some(
                  (x) => x["kind"] === "probe" && ["done", "failed"].includes(x["state"]),
                ),
              ),
              Stream.runHead,
            ),
          ),
        );
        if (seen._tag !== "Some") throw new Error("the watch ended before the probe did");
        return seen.value;
      });

    return { call, download, probed, probe, tunneled: route.tunneled };
  });

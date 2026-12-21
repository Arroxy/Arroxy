// The dev renderer's way to its checkout's dev daemon (CONTRIBUTING.md,
// Traps): a same-origin path on the dev server, so the bundle names no host
// or port.  Only a page this server served, on this computer, may use it:
// another device reaches a core through the remote transport (ARCHITECTURE.md,
// Security), which doesn't exist yet.  `/core/socket` carries
// the loopback WebSocket, sent on with the renderer's own origin, which the
// daemon requires; `/core/prove` makes the client's proof with the daemon's
// token, which stays in this process, as the shell's does for its window
// (ARCHITECTURE.md, Security); `/core/play/…` is a GET or HEAD of the
// daemon's playback path `/play/…`, sent on as a media element's own, with
// no origin, and answered as the daemon answers it.  Nothing else of the
// daemon is reachable.  Only for a dev data folder: never the real per-user
// one, which holds a real user's downloads.

import * as http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import type { Plugin } from "vite";
import { loopbackEndpoint } from "@arroxy/client/node/connect";
import { tokenProver } from "@arroxy/client/session";
import { LOOPBACK_HOST, RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { defaultDataFolder, userDataFolder } from "@arroxy/os/dataFolder";
import { readDiscovery } from "@arroxy/os/discovery";

/** The paths the renderer reaches the core at, on its own origin. */
export const CORE_SOCKET = "/core/socket";
export const CORE_PROVE = "/core/prove";
export const CORE_PLAY = "/core/play/";

const checkout = fileURLToPath(new URL("../../..", import.meta.url));

// Old Arroxy's data folders: `arroxy` in the roaming or config folder, and
// its Flatpak's.
const oldArroxyFolders = () =>
  process.platform === "win32"
    ? [path.join(process.env["APPDATA"] ?? path.join(os.homedir(), "AppData", "Roaming"), "arroxy")]
    : process.platform === "darwin"
      ? [path.join(os.homedir(), "Library", "Application Support", "arroxy")]
      : [
          path.join(process.env["XDG_CONFIG_HOME"] ?? path.join(os.homedir(), ".config"), "arroxy"),
          path.join(
            os.homedir(),
            ".var",
            "app",
            "io.github.antonio_orionus.Arroxy",
            "config",
            "arroxy",
          ),
        ];

// A folder as this OS compares it: through its links, case aside on macOS and Windows.
const same = (f: string) => {
  let real = path.resolve(f);
  try {
    real = fs.realpathSync(real);
  } catch {
    /* not there yet: as written */
  }
  return process.platform === "linux" ? real : real.toLowerCase();
};

/**
 * The data folder the dev renderer reaches: `data`, else `ARROXY_DATA`,
 * else this checkout's dev data folder; never this user's real one, nor
 * old Arroxy's, which hold a real user's downloads.
 */
export const devData = (data?: string): string => {
  const folder = path.resolve(data ?? defaultDataFolder(checkout));
  if ([userDataFolder(), ...oldArroxyFolders()].some((real) => same(real) === same(folder)))
    throw new Error(
      `The dev renderer never reaches a real user's data folder (${folder}): use this checkout's dev daemon, \`pnpm dev start\``,
    );
  return folder;
};

const loopbackNames = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Whether a request comes from this computer and names this server by a
// loopback name, never one a rebound DNS name could give; and that name.
const loopbackCall = (req: IncomingMessage) => {
  const from = req.socket.remoteAddress ?? "";
  const host = req.headers.host ?? "";
  return (from === "::1" || from.startsWith("127.") || from.startsWith("::ffff:127.")) &&
    loopbackNames.has(URL.parse(`http://${host}`)?.hostname ?? "")
    ? host
    : undefined;
};

/**
 * Whether a request came from a page this server served, on this computer:
 * its connection is from loopback, it names this server by a loopback name,
 * never one a rebound DNS name could give, and its origin is that address.
 */
export const ownPage = (req: IncomingMessage) => {
  const host = loopbackCall(req);
  const scheme = (req.socket as { encrypted?: boolean }).encrypted ? "https" : "http";
  return host !== undefined && req.headers.origin === `${scheme}://${host}`;
};

/**
 * `ownPage`, or a GET or HEAD the browser says its own page sent: a browser
 * sends no origin with a page's own GET, such as a video's, but says where
 * it came from in `Sec-Fetch-Site`, which no page can set.  Only for reads
 * of the playback path, which change nothing.
 */
const ownPageRead = (req: IncomingMessage) =>
  ownPage(req) ||
  ((req.method === "GET" || req.method === "HEAD") &&
    loopbackCall(req) !== undefined &&
    req.headers.origin === undefined &&
    req.headers["sec-fetch-site"] === "same-origin");

const body = (req: IncomingMessage) =>
  new Promise<string>((done, fail) => {
    let text = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => {
      text += c;
      if (text.length > 4096) {
        req.destroy();
        fail(new Error("Too long for a proof"));
      }
    });
    req.on("end", () => done(text));
    req.on("error", fail);
  });

// `/core/prove`: the page's nonces and the daemon's proof in, the client's
// proof or "proof_failed" out, made with the token the daemon wrote.
const prove = async (data: string, req: IncomingMessage, res: ServerResponse) => {
  const reply = (status: number, value: unknown) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(value));
  };
  if (!ownPage(req)) return reply(403, { error: "Only this server's own page, on this computer" });
  if (req.method !== "POST") return reply(405, { error: "POST only" });
  const token = readDiscovery(data)?.token;
  if (token === undefined) return reply(503, { error: `No daemon runs on ${data}` });
  try {
    const p = JSON.parse(await body(req)) as Record<string, unknown>;
    reply(
      200,
      await tokenProver(token).prove({
        kind: String(p["kind"]),
        clientNonce: String(p["clientNonce"]),
        daemonNonce: String(p["daemonNonce"]),
        daemonMac: String(p["daemonMac"]),
      }),
    );
  } catch (e) {
    reply(400, { error: String(e) });
  }
};

// `/core/socket`: the upgrade sent on to the daemon's loopback port as the
// renderer's own page would send it, then the bytes both ways.
// The browser's socket is guarded before anything else: the browser may reset
// it at any point, one this path refused included.
const tunnel = async (data: string, req: IncomingMessage, client: Duplex) => {
  let daemon: net.Socket | undefined;
  const end = () => {
    daemon?.destroy();
    client.destroy();
  };
  client.on("error", end);
  client.on("close", end);
  if (!ownPage(req)) return void client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const url = await Effect.runPromise(loopbackEndpoint(data, "shell"));
  const port = typeof url === "string" ? Number(new URL(url).port) : undefined;
  if (port === undefined) return void client.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
  if (client.destroyed) return;
  const socket = net.connect(port, LOOPBACK_HOST, () => {
    const head = [
      `GET / HTTP/1.1`,
      `Host: ${LOOPBACK_HOST}:${port}`,
      `Origin: ${RENDERER_ORIGIN}`,
      ...Object.entries(req.headers)
        .filter(([k]) => /^(upgrade|connection|sec-websocket-(key|version|protocol))$/i.test(k))
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`),
    ];
    socket.write(`${head.join("\r\n")}\r\n\r\n`);
    socket.pipe(client).pipe(socket);
  });
  daemon = socket;
  socket.on("error", end);
  socket.on("close", end);
};

// The request headers a media read needs, which go on to the daemon; any
// other, the page's cookies and origin included, stays here.
const playHeaders = /^(range|if-range|accept|accept-encoding)$/i;

// What may follow `/core/play/`: a playback's id, then a path inside it with
// no `.` or `..` step, even an encoded one, so nothing but a playback's own
// files is reached through it.
const playPath = (rest: string) => {
  const path = rest.split(/[?#]/, 1)[0]!;
  let plain: string;
  try {
    plain = decodeURIComponent(path);
  } catch {
    return false;
  }
  return /^[0-9a-f]{32}\//.test(path) && !plain.split(/[/\\]/).some((step) => /^\.\.?$/.test(step));
};

// `/core/play/…`: the daemon's `/play/…` as the renderer's player reads it in
// the app, at the daemon's own loopback name, the answer streamed back as it
// comes.
const play = async (data: string, req: IncomingMessage, res: ServerResponse) => {
  const refuse = (status: number) => {
    res.statusCode = status;
    res.end();
  };
  if (req.method !== "GET" && req.method !== "HEAD") return refuse(ownPage(req) ? 405 : 403);
  if (!ownPageRead(req)) return refuse(403);
  const rest = req.url!.slice(CORE_PLAY.length);
  if (!playPath(rest)) return refuse(404);
  const url = await Effect.runPromise(loopbackEndpoint(data, "shell"));
  const port = typeof url === "string" ? Number(new URL(url).port) : undefined;
  if (port === undefined) return refuse(503);
  const daemon = http.request(
    {
      host: LOOPBACK_HOST,
      port,
      method: req.method,
      path: `/play/${rest}`,
      headers: {
        ...Object.fromEntries(Object.entries(req.headers).filter(([k]) => playHeaders.test(k))),
        host: `${LOOPBACK_HOST}:${port}`,
      },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
      answer.on("error", () => res.destroy());
    },
  );
  daemon.on("error", () => (res.headersSent ? res.destroy() : refuse(502)));
  // A player that stops reading, as on a seek, ends the daemon's read too.
  res.on("close", () => daemon.destroy());
  daemon.end();
};

type Server = {
  readonly middlewares: {
    use: (f: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  };
  readonly httpServer: {
    on: (event: "upgrade", f: (req: IncomingMessage, socket: Duplex) => void) => void;
  } | null;
};

const serve = (data: string) => (server: Server) => {
  server.middlewares.use((req, res, next) => {
    if (req.url === CORE_PROVE) void prove(data, req, res);
    else if (req.url?.startsWith(CORE_PLAY)) void play(data, req, res).catch(() => res.destroy());
    else next();
  });
  server.httpServer?.on("upgrade", (req, socket) => {
    if (req.url === CORE_SOCKET) void tunnel(data, req, socket).catch(() => socket.destroy());
  });
};

/** The dev and preview servers' core path, for the dev daemon on `data` (`devData`). */
export const corePath = (data?: string): Plugin => {
  let folder: string | undefined;
  const on = (server: Server) => serve((folder ??= devData(data)))(server);
  return { name: "arroxy-core-path", configureServer: on, configurePreviewServer: on };
};

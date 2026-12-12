import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { githubRelease, type Host, httpRun, store } from "./hosts.ts";
import { storeServer } from "./store-server.ts";

const servers: Array<net.Server> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

// A hand-written fake of GitHub's release API.  `refuse` is modeled on its
// answer to an upload with a token that can read the repository but not
// write to it: a 403 sent at once, the connection closed with the body
// unread.  `lose` drops every upload of more than one byte unanswered, as a
// network that fails mid-upload would, and takes a one-byte one.  `take`
// takes every upload.
const fakeGitHub = async (
  mode: "refuse" | "lose" | "take",
  via?: (at: string) => Promise<string>,
) => {
  const assets = new Map<number, { name: string; size: number }>();
  let next = 1;
  const server = http.createServer((req, res) => {
    const json = (status: number, body: unknown) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && url.pathname === "/repos/o/r/releases/tags/tools")
      json(200, { id: 7 });
    else if (req.method === "GET" && url.pathname === "/repos/o/r/releases/7/assets")
      json(
        200,
        [...assets].map(([id, a]) => ({ id, ...a })),
      );
    else if (req.method === "DELETE" && url.pathname.startsWith("/repos/o/r/releases/assets/")) {
      assets.delete(Number(url.pathname.split("/").pop()));
      res.writeHead(204).end();
    } else if (req.method === "POST" && url.pathname === "/repos/o/r/releases/7/assets") {
      if (mode === "refuse") {
        res.on("finish", () => req.socket.destroy());
        json(403, { message: "Resource not accessible by personal access token" });
      } else if (mode === "lose" && Number(req.headers["content-length"]) > 1) req.socket.destroy();
      else {
        let size = 0;
        req
          .on("data", (d: Buffer) => (size += d.length))
          .on("end", () => {
            assets.set(next, { name: url.searchParams.get("name") ?? "", size });
            json(201, { id: next++ });
          });
      }
    } else json(404, { message: "Not Found" });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const direct = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const at = via === undefined ? direct : await via(direct);
  return {
    assets,
    host: githubRelease({
      repo: "o/r",
      tag: "tools",
      token: "t",
      endpoints: { api: at, uploads: at, web: at },
    }),
  };
};

it("a GitHub upload refused before its body is read fails with GitHub's answer", async () => {
  const gh = await fakeGitHub("refuse");
  await expect(
    gh.host.put("yt-dlp-1-darwin-arm64.tar.br", new Uint8Array(64 << 20)),
  ).rejects.toThrow(
    "o/r/yt-dlp-1-darwin-arm64.tar.br: upload: HTTP 403 " +
      '{"message":"Resource not accessible by personal access token"}',
  );
});

it("a GitHub upload lost on the way fails with its own network error, and leaves no file on the release", async () => {
  const gh = await fakeGitHub("lose");
  await expect(
    gh.host.put("yt-dlp-1-darwin-arm64.tar.br", new Uint8Array(64 << 20)),
  ).rejects.toThrow(/^o\/r\/yt-dlp-1-darwin-arm64\.tar\.br: upload: \w*Error/);
  expect([...gh.assets.values()].map((a) => a.name)).toEqual([]);
});

// A hand-written fake of a NAT between a runner and a host, modeled on
// Azure's, which forgets a connection left idle for minutes without telling
// either end, and answers the connection's next packet with a reset.
// `forget` forgets every connection open now, as the idle minutes of a
// build do.
const nat = () => {
  const flows = new Set<{ dead: boolean; up: net.Socket }>();
  return {
    via: async (target: string) => {
      const { port } = new URL(target);
      const server = net.createServer((c) => {
        const up = net.connect(Number(port), "127.0.0.1");
        const flow = { dead: false, up };
        flows.add(flow);
        c.on("data", (d) => (flow.dead ? c.resetAndDestroy() : up.write(d)));
        up.on("data", (d) => c.write(d));
        up.on("close", () => flow.dead || c.end());
        c.on("close", () => up.destroy());
        c.on("error", () => {});
        up.on("error", () => {});
      });
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    forget: () => {
      for (const flow of flows) {
        flow.dead = true;
        flow.up.destroy();
      }
    },
  };
};

const behindNat: Record<string, (n: ReturnType<typeof nat>) => Promise<Host>> = {
  "GitHub release": async (n) => (await fakeGitHub("take", n.via)).host,
  store: async (n) => {
    const root = tempFolder("store-");
    const tools = path.join(root, "tools");
    fs.mkdirSync(tools);
    const s = storeServer(
      new Map([[crypto.createHash("sha256").update("token").digest("hex"), tools]]),
    );
    servers.push(s);
    await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
    const at = await n.via(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
    return store({ url: at, run: httpRun({ url: at, token: "token" }) });
  },
};

it.each(Object.keys(behindNat))(
  "a %s takes an upload though the network forgot, unannounced, the idle connections opened before it",
  async (kind) => {
    const n = nat();
    const host = await behindNat[kind]!(n);
    expect((await host.files()).size).toBe(0);
    n.forget();
    const bytes = new Uint8Array(8 << 20).fill(7);
    await host.put("yt-dlp-1-darwin-arm64.tar.br", bytes);
    expect((await host.files()).get("yt-dlp-1-darwin-arm64.tar.br")?.size).toBe(bytes.length);
  },
);

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { afterEach, expect, it } from "vitest";
import { tempFolder } from "../../packages/dev/src/temp.ts";
import { holds, httpRun, store } from "./hosts.ts";
import { storeServer } from "./store-server.ts";

const servers: Array<http.Server> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
const listen = async (server: http.Server) => {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

// The publish scripts' store host talking to the store server as the
// release workflows do: one token per folder, `updates` and `tools`.
const setup = async () => {
  const dir = tempFolder("store-");
  const root = path.join(dir, "updates");
  const tools = path.join(dir, "tools");
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  const digest = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
  const at = await listen(
    storeServer(
      new Map([
        [digest("updates-token"), root],
        [digest("tools-token"), tools],
      ]),
    ),
  );
  const run = httpRun({ url: at, token: "updates-token" });
  return {
    dir,
    root,
    tools,
    at,
    run,
    host: store({ url: "https://updates.example.test", run }),
  };
};
const sha256 = (b: Uint8Array) => crypto.createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new Uint8Array(Buffer.from(s));

it("a store lists each file put on it with the size and SHA-256 that say it holds those bytes, and gives them back", async () => {
  const { host } = await setup();
  const exe = bytes("Arroxy-win-x64-Setup.exe's bytes");
  const object = bytes("a Flatpak object");
  await host.put("Arroxy-win-x64-Setup.exe", exe);
  await host.put("flatpak/repo/objects/ab/cdef.filez", object);
  const held = await host.files();
  expect([...held.keys()].toSorted()).toEqual([
    "Arroxy-win-x64-Setup.exe",
    "flatpak/repo/objects/ab/cdef.filez",
  ]);
  expect(holds(held.get("Arroxy-win-x64-Setup.exe"), exe)).toBe(true);
  expect(holds(held.get("flatpak/repo/objects/ab/cdef.filez"), object)).toBe(true);
  expect(holds(held.get("Arroxy-win-x64-Setup.exe"), object)).toBe(false);
  expect(await host.get("flatpak/repo/objects/ab/cdef.filez")).toEqual(object);
});

it.each([
  {
    case: "other bytes than its SHA-256",
    size: (b: Uint8Array) => b.length,
    hash: () => "0".repeat(64),
  },
  { case: "fewer bytes than its size", size: (b: Uint8Array) => b.length + 1, hash: sha256 },
  { case: "more bytes than its size", size: (b: Uint8Array) => b.length - 1, hash: sha256 },
])("a put of $case is refused and the file before it stays served", async (row) => {
  const { root, run, host } = await setup();
  const before = bytes("latest.yml for 1.0.0");
  await host.put("latest.yml", before);
  const next = bytes("latest.yml for 1.0.1, cut short");
  const answer = await run(`put latest.yml ${row.size(next)} ${row.hash(next)}`, next);
  expect(answer.status).toBe(2);
  expect(fs.readFileSync(path.join(root, "latest.yml"))).toEqual(Buffer.from(before));
  expect(fs.readdirSync(path.join(root, "..", ".updates.incoming"))).toEqual([]);
});

it.each(["../outside", "a/../../outside", ".hidden", "flatpak/.hidden", "/etc/passwd", "a//b"])(
  "a store refuses the name %j, which could leave its folder or reach a hidden file",
  async (name) => {
    const { dir, root, run } = await setup();
    const data = bytes("x");
    for (const request of [`put ${name} 1 ${sha256(data)}`, `get ${name}`, `remove ${name}`])
      expect((await run(request, data)).status).toBe(2);
    await expect(store({ url: "https://updates.example.test", run }).get(name)).rejects.toThrow(
      /usage/,
    );
    expect(
      fs
        .readdirSync(dir)
        .filter((n) => n !== ".updates.incoming")
        .toSorted(),
    ).toEqual(["tools", "updates"]);
    expect(fs.readdirSync(root)).toEqual([]);
  },
);

it("removing a file takes it off the store, and get of a file the store doesn't hold answers none", async () => {
  const { host } = await setup();
  await host.put("tools.json", bytes("{}"));
  await host.remove("tools.json");
  await host.remove("tools.json");
  expect(await host.get("tools.json")).toBeUndefined();
  expect((await host.files()).size).toBe(0);
});

// A web server may compress a JSON or text answer for a client that
// accepts it, and the tools list is JSON.
it("a store's file is read through its public folder as stored, even where the server compresses what the client accepts", async () => {
  const list = Buffer.from(JSON.stringify({ format: 1, tools: {} }));
  const server = http.createServer((req, res) => {
    const gzip = /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
    res.writeHead(200, {
      "content-type": "application/json",
      ...(gzip ? { "content-encoding": "gzip" } : {}),
    });
    res.end(gzip ? zlib.gzipSync(list) : list);
  });
  const host = store({ url: await listen(server), run: (await setup()).run });
  expect(Buffer.from((await host.served("manifest.json")) ?? [])).toEqual(list);
});

it("a store request reaches only its token's folder, and one with no or another token is refused before its body is sent", async () => {
  const { root, tools, at } = await setup();
  await httpRun({ url: at, token: "tools-token" })(
    "put tools.json 2 " + sha256(bytes("{}")),
    bytes("{}"),
  );
  expect(fs.readdirSync(tools)).toEqual(["tools.json"]);
  expect(fs.readdirSync(root)).toEqual([]);
  for (const authorization of [
    undefined,
    "Bearer updates-token-not",
    "Basic dXBkYXRlcy10b2tlbg==",
  ]) {
    // Headers only: the answer must come while the 64 MiB body is unsent.
    const answer = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = http.request(`${at}/.store/`, {
        method: "POST",
        headers: {
          "content-length": String(64 << 20),
          "store-request": `put big.bin ${64 << 20} ${"0".repeat(64)}`,
          ...(authorization === undefined ? {} : { authorization }),
        },
      });
      req.on("response", resolve).on("error", reject);
      req.flushHeaders();
    });
    answer.resume();
    expect(answer.statusCode).toBe(401);
  }
  expect(fs.readdirSync(root)).toEqual([]);
  expect(fs.existsSync(path.join(path.dirname(root), ".updates.incoming"))).toBe(false);
});

it("a store client fails, rather than reading no file or an empty store, when the answer isn't the store's: a host without the store's route, or a listing the store server failed", async () => {
  const site = await listen(
    http.createServer((_, res) => {
      res.writeHead(404).end("not found");
    }),
  );
  const foreign = store({ url: site, run: httpRun({ url: site, token: "updates-token" }) });
  await expect(foreign.get("latest.yml")).rejects.toThrow(/404/);
  await expect(foreign.files()).rejects.toThrow(/404/);
  const { root, host } = await setup();
  fs.rmSync(root, { recursive: true });
  await expect(host.files()).rejects.toThrow(/500/);
});

it("a store client refuses to send its token over plain HTTP to another machine", () => {
  expect(() => httpRun({ url: "http://updates.example.test", token: "t" })).toThrow(/https/);
});

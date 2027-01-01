// A large file straight behind a link, fetched by the real aria2-next into a
// file the core holds, from a site of the test's own; and by a stand-in for the
// other downloader wherever aria2-next can't.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Option, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { overSeveral } from "@arroxy/engine-aria2/aria2";
import type { Downloader, StraightFiles } from "@arroxy/engine/downloader";
import type { Live, Route, ToolRef } from "@arroxy/engine/values";
import { spawner } from "../../engine-ytdlp/test/tools.ts";
import { dataFolderFiles } from "../src/files.ts";
import { holdsIn } from "../src/holds.ts";

const SIZE = 24 * 1024 * 1024;
const bytes = (version: number) => {
  const b = Buffer.alloc(SIZE);
  for (let i = 0; i < SIZE; i += 4) b.writeUInt32LE((i * 2654435761 + version) >>> 0, i);
  return b;
};
const versions = [bytes(1), bytes(2)];

// What the site does with one link.
interface Served {
  version?: 0 | 1;
  rate?: number; // bytes/s of each connection
  most?: number; // connections at once, others refused
  dead?: boolean;
  noTag?: boolean;
}
let site: http.Server;
let tool: ToolRef;
const links = new Map<string, Served & { open: number; peak: number; sent: number }>();
beforeAll(async () => {
  tool = await unpackDevTool("aria2-next", tempFolder("aria2-next"));
  site = http.createServer((req, res) => {
    const link = links.get(req.url ?? "");
    if (link === undefined || link.dead === true) return void res.writeHead(403).end();
    if (link.open >= (link.most ?? Infinity)) return void res.writeHead(403).end();
    const version = link.version ?? 0;
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const from = Number(m?.[1] ?? 0);
    const to = m?.[2] ? Number(m[2]) : SIZE - 1;
    res.writeHead(m === null ? 200 : 206, {
      "accept-ranges": "bytes",
      "content-type": "application/octet-stream",
      "content-length": to - from + 1,
      ...(link.noTag ? {} : { etag: `"v${version}"` }),
      ...(m === null ? {} : { "content-range": `bytes ${from}-${to}/${SIZE}` }),
    });
    link.open++;
    link.peak = Math.max(link.peak, link.open);
    res.once("close", () => link.open--);
    const piece = 64 * 1024;
    let at = from;
    const next = () => {
      if (res.destroyed) return;
      // Its file changed: what it was sending is cut off.
      if ((link.version ?? 0) !== version || link.dead === true) return void res.destroy();
      const end = Math.min(at + piece, to + 1);
      res.write(versions[version]!.subarray(at, end));
      link.sent += end - at;
      at = end;
      if (at > to) return void res.end();
      setTimeout(next, (piece / (link.rate ?? 8 << 20)) * 1000);
    };
    next();
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
});
afterAll(() => void site.close());

const constant = <A>(a: A): Live<A> => ({ get: Effect.succeed(a), changes: Stream.make(a) });

let n = 0;
const setup = (
  served: Served = {},
  o: { readonly route?: Route; readonly own?: boolean; readonly tool?: ToolRef | null } = {},
) => {
  const at = `/file-${++n}`;
  const link = { open: 0, peak: 0, sent: 0, ...served };
  links.set(at, link);
  const folder = tempFolder("work");
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}${at}`;
  const again: Array<string> = [];
  const others: Array<string> = [];
  // The one it takes over from, which only says that it was asked.
  const inner: Downloader = {
    id: "other",
    claims: () => "catch_all",
    routes: ["direct", "http_proxy", "socks_proxy"],
    tools: { probe: [], fetch: [] },
    live: { spacing: false },
    seeds: false,
    filtersAtSite: [],
    leaves: () => (names) =>
      names.filter((x) => x.startsWith("0.")).map((file) => ({ file, state: "partial" })),
    open: () =>
      Effect.succeed({
        probe: () => Effect.die("not asked"),
        fetch: () =>
          Effect.sync(() => {
            others.push(fs.readdirSync(folder).join());
            return [{ format: "0", parts: [], path: "other" }];
          }),
      }),
  };
  const files: StraightFiles = {
    of: (_data, _picks, run) => ({
      format: "0",
      from: { http: run.http, url, headers: { "user-agent": "test" } },
      as: "0.bin",
      own: o.own === true,
    }),
    refusedWith: (status) => ({
      _tag: "engine_error",
      code: `refused_${status}`,
      class: { _tag: "reprobe" },
    }),
  };
  let done = 0;
  const fetch = (fresh = false) =>
    Effect.scoped(
      Effect.gen(function* () {
        const inst = yield* overSeveral(inner, files).open({
          identity: { _tag: "anonymous" },
          route: o.route ?? { _tag: "direct" },
        });
        return yield* inst.fetch({
          data: {},
          picks: [{ format: "0", parts: ["file"] }],
          folder,
          holds: holdsIn(dataFolderFiles, folder),
          ...(fresh ? { fresh: true as const } : {}),
          run: {
            tools: o.tool === null ? {} : { "aria2-next": o.tool ?? tool },
            cacheDir: folder,
            scratch: tempFolder("scratch"),
            http: yield* HttpClient.HttpClient,
            spacing: constant<number | undefined>(undefined),
            rate: constant<number | undefined>(undefined),
            mostConnections: 4,
          },
          ending: Effect.never,
          report: {
            progress: (p) => Effect.sync(() => void (done = p.done ?? 0)),
            notice: () => Effect.void,
            strategy: () => Effect.void,
            beganAgain: (why) => Effect.sync(() => void again.push(why)),
          },
        });
      }),
    ).pipe(Effect.provide(layer));
  const layer = Layer.mergeAll(spawner, NodeFileSystem.layer, FetchHttpClient.layer);
  // The core's note of what is safely there, if it has made one.
  const note = () => {
    const file = path.join(folder, ".kept.hold.0.json");
    if (!fs.existsSync(file)) return undefined;
    return (JSON.parse(fs.readFileSync(file, "utf8")) as { safe?: { mark: string } }).safe;
  };
  // Runs until the site has sent this much and the core has made a note of it.
  const until = (sent: number) =>
    Effect.gen(function* () {
      const before = JSON.stringify(note());
      const fiber = yield* Effect.forkChild(Effect.exit(fetch()));
      yield* Effect.promise(async () => {
        while (link.sent < sent || JSON.stringify(note()) === before)
          await new Promise((r) => setTimeout(r, 50));
      });
      return fiber;
    });
  return {
    link,
    folder,
    again,
    others,
    fetch,
    until,
    note,
    done: () => done,
    whole: (version = 0) => fs.readFileSync(path.join(folder, "0.bin")).equals(versions[version]!),
  };
};

describe("a large file by aria2-next", () => {
  it.live("comes over four connections, and whole", () =>
    Effect.gen(function* () {
      const t = setup();
      const [file] = yield* t.fetch();
      expect(file).toMatchObject({ format: "0", bytes: SIZE });
      expect(t.whole()).toBe(true);
      expect(t.link.peak).toBe(4);
      expect(t.done()).toBe(SIZE);
      expect(fs.readdirSync(t.folder)).toEqual(["0.bin"]);
    }),
  );

  it.live("goes on after a stop with what it has", () =>
    Effect.gen(function* () {
      const t = setup({ rate: 1 << 20 });
      yield* Fiber.interrupt(yield* t.until(SIZE / 4));
      const { mark } = t.note()!;
      const before = t.link.sent;
      t.link.rate = 256 << 10;
      const fiber = yield* t.until(before + 1);
      // It left alone what the core wrote past the file's end.
      expect(t.note()!.mark).toBe(mark);
      t.link.rate = 16 << 20;
      yield* Fiber.join(fiber);
      expect(t.whole()).toBe(true);
      // All but what was under way as it was stopped.
      expect(t.link.sent).toBeLessThan(SIZE * 1.05);
      expect(t.again).toEqual([]);
    }),
  );

  it.live("is of one version when the site's file changes, stopped or not", () =>
    Effect.gen(function* () {
      const stopped = setup({ rate: 1 << 20 });
      yield* Fiber.interrupt(yield* stopped.until(SIZE / 4));
      Object.assign(stopped.link, { version: 1, rate: 16 << 20 });
      yield* stopped.fetch();
      expect([stopped.whole(1), stopped.again]).toEqual([true, ["another"]]);

      const running = setup({ rate: 1 << 20 });
      const fiber = yield* running.until(SIZE / 4);
      Object.assign(running.link, { version: 1, rate: 16 << 20 });
      yield* Fiber.join(fiber);
      expect([running.whole(1), running.again]).toEqual([true, ["another"]]);

      // A person's own is theirs to begin again.
      const own = setup({ rate: 1 << 20 }, { own: true });
      yield* Fiber.interrupt(yield* own.until(SIZE / 4));
      own.link.version = 1;
      expect(yield* Effect.flip(own.fetch())).toMatchObject({
        code: "another_file",
        class: { _tag: "start_over" },
      });
    }),
  );

  it.live("keeps what it has when its site refuses it, and says so", () =>
    Effect.gen(function* () {
      const t = setup({ rate: 1 << 20 });
      const fiber = yield* t.until(SIZE / 4);
      t.link.dead = true;
      const end = yield* Fiber.join(fiber);
      expect(end).toMatchObject({ _tag: "Failure" });
      expect(yield* Effect.flip(t.fetch())).toMatchObject({ code: "refused_403" });
      const kept = yield* holdsIn(dataFolderFiles, t.folder).kept("0");
      expect(Option.fromUndefinedOr(kept)._tag).toBe("Some");
      expect(t.others).toEqual([]);
    }),
  );

  it.live("comes over one connection from a site that refuses several", () =>
    Effect.gen(function* () {
      const t = setup({ most: 1 });
      yield* t.fetch();
      expect([t.whole(), t.link.peak]).toEqual([true, 1]);
    }),
  );

  it.live("is the other downloader's where aria2-next can't", () =>
    Effect.gen(function* () {
      for (const [why, t] of Object.entries({
        "it isn't there": setup({}, { tool: null }),
        "it doesn't start": setup(
          {},
          { tool: { ...tool, files: { "aria2-next": path.join(tool.dir, "none") } } },
        ),
        "its site names no version": setup({ noTag: true }),
        "a route it can't take": setup(
          {},
          { route: { _tag: "proxy", url: "socks4://127.0.0.1:9" } },
        ),
      })) {
        expect(yield* t.fetch(), why).toMatchObject([{ path: "other" }]);
        expect(t.others, why).toEqual([""]);
      }
    }),
  );

  it.live("never goes around a proxy", () =>
    Effect.gen(function* () {
      const env = { no_proxy: process.env["no_proxy"], NO_PROXY: process.env["NO_PROXY"] };
      process.env["no_proxy"] = process.env["NO_PROXY"] = "127.0.0.1";
      const t = setup({}, { route: { _tag: "proxy", url: "http://127.0.0.1:9" } });
      yield* Effect.exit(t.fetch());
      for (const [k, v] of Object.entries(env))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      // The one look of the adapter's own, whose client here takes no proxy.
      expect(t.link.sent).toBeLessThan(1024 * 1024);
    }),
  );
});

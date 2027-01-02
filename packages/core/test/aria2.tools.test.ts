// A large file straight behind a link, fetched by the real aria2-next into a
// file the core holds, from a site of the test's own; and by a stand-in for the
// other downloader wherever aria2-next can't.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { afterAll, beforeAll, describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream, SubscriptionRef } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { tempFolder } from "@arroxy/dev/temp";
import { goesWithout, unpackDevTool } from "@arroxy/dev/tools";
import { overSeveral } from "@arroxy/engine-aria2/aria2";
import type { Downloader, StraightFiles } from "@arroxy/engine/downloader";
import type { Live, Route, Run, ToolRef } from "@arroxy/engine/values";
import { spawner } from "../../engine-ytdlp/test/tools.ts";
import { dataFolderFiles } from "../src/files.ts";
import { holdsIn } from "../src/holds.ts";

const SIZE = 24 * 1024 * 1024;
const bytes = (version: number) => {
  const b = Buffer.alloc(SIZE);
  for (let i = 0; i < SIZE; i += 4) b.writeUInt32LE((i * 2654435761 + version) >>> 0, i);
  return b;
};
// The third is the first but for one byte, which no few samples of it show.
const versions = [bytes(1), bytes(2), bytes(1)];
versions[2]![1_500_000]! ^= 1;

// What the site does with one link.
interface Served {
  version?: 0 | 1 | 2;
  rate?: number; // bytes/s of each connection
  most?: number; // connections at once, others refused, and sooner than the one is answered
  dead?: boolean;
  noTag?: boolean;
  page?: boolean; // a web page in the file's place, of no length said
  pageOnceSeen?: boolean; // that page from the second request on
  // Every request fails but the adapter's own look, until its next one.
  outage?: "begins" | "on";
  looks?: boolean; // only the adapter's own look is served
  // Each of its servers has its own tag, and all one date.
  servers?: boolean;
  begun?: number; // the version first asked for
}
let site: http.Server;
let tool: ToolRef;
// Whether this run tests a release that isn't given aria2-next.
const without = goesWithout("aria2-next");
const links = new Map<
  string,
  Served & { open: number; peak: number; sent: number; asked: number; direct: number }
>();
// Passes on what it is asked, marked as come through it.
let proxy: http.Server;
beforeAll(async () => {
  tool = await unpackDevTool("aria2-next", tempFolder("aria2-next"));
  site = http.createServer((req, res) => {
    const link = links.get(req.url ?? "");
    if (link === undefined) return void res.writeHead(404).end();
    link.asked++;
    if (req.headers["x-through"] === undefined) link.direct++;
    if (link.page === true || (link.pageOnceSeen === true && link.asked > 1))
      return void res.writeHead(200, { "content-type": "text/html" }).end("<html>gone</html>");
    if (req.headers.range === "bytes=0-0") {
      if (link.outage === "on") delete link.outage;
    } else if (link.looks === true) {
      return void res.writeHead(403).end();
    } else if (link.outage !== undefined) {
      link.outage = "on";
      return void res.writeHead(502).end();
    }
    if (link.dead === true) return void res.writeHead(403).end();
    if (link.open >= (link.most ?? Infinity)) return void res.writeHead(403).end();
    const version = link.version ?? 0;
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    const from = Number(m?.[1] ?? 0);
    const to = m?.[2] ? Number(m[2]) : SIZE - 1;
    link.open++;
    link.peak = Math.max(link.peak, link.open);
    let counted = true;
    const leaves = () => {
      if (counted) link.open--;
      counted = false;
    };
    res.once("close", leaves);
    const piece = 64 * 1024;
    let at = from;
    // Going on, aria2-next asks for the whole file first, for its version, and
    // drops that once its notes are on the drive.  How much would come until then
    // is the machine's speed, so all but a first piece waits longer than that
    // takes: `sent` then tells what it fetched again.  Nor does it count as open
    // meanwhile, since the next request may be here before word that it is dropped.
    let hold = from === 0 && to > 0 && link.begun === version;
    if (to > 0) link.begun ??= version;
    const next = () => {
      if (res.destroyed) return;
      if (!res.headersSent)
        res.writeHead(m === null ? 200 : 206, {
          "accept-ranges": "bytes",
          "content-type": "application/octet-stream",
          "content-length": to - from + 1,
          ...(link.noTag
            ? {}
            : link.servers
              ? { etag: `"s${link.asked % 3}"`, "last-modified": "Mon, 05 Jan 2026 10:00:00 GMT" }
              : { etag: `"v${version}"` }),
          ...(m === null ? {} : { "content-range": `bytes ${from}-${to}/${SIZE}` }),
        });
      // Its file changed: what it was sending is cut off.
      if ((link.version ?? 0) !== version || link.dead === true || link.page === true)
        return void res.destroy();
      const end = Math.min(at + piece, to + 1);
      res.write(versions[version]!.subarray(at, end));
      link.sent += end - at;
      at = end;
      if (at > to) return void res.end();
      setTimeout(next, hold ? 5000 : (piece / (link.rate ?? 8 << 20)) * 1000);
      if (hold) leaves();
      hold = false;
    };
    setTimeout(next, link.most === undefined ? 0 : 200);
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  proxy = http.createServer((req, res) => {
    const on = http.request(
      req.url ?? "",
      { method: req.method ?? "GET", headers: { ...req.headers, "x-through": "1" } },
      (from) => {
        res.writeHead(from.statusCode ?? 502, from.headers);
        from.pipe(res);
      },
    );
    on.on("error", () => res.destroy());
    res.on("close", () => on.destroy());
    on.end();
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
});
afterAll(() => {
  site.close();
  proxy.close();
});

const constant = <A>(a: A): Live<A> => ({ get: Effect.succeed(a), changes: Stream.make(a) });

let n = 0;
const setup = (
  served: Served = {},
  o: { route?: Route; own?: boolean; tool?: ToolRef | null } = {},
) => {
  const at = `/file-${++n}`;
  const link = { open: 0, peak: 0, sent: 0, asked: 0, direct: 0, ...served };
  links.set(at, link);
  const folder = tempFolder("work");
  const url = `http://127.0.0.1:${(site.address() as AddressInfo).port}${at}`;
  const again: Array<string> = [];
  const others: Array<string> = [];
  const with_: typeof o & { otherRefused?: boolean; host?: string } = { ...o };
  // The one it takes over from, which only says that it was asked, and what was
  // there once it had a byte.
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
        fetch: (a) =>
          Effect.gen(function* () {
            if (with_.otherRefused === true) return yield* Effect.fail(files.refusedWith(410));
            yield* a.report.progress({ done: 1, unit: "bytes" });
            others.push(fs.readdirSync(folder).join());
            return [{ format: "0", parts: [], path: "other" }];
          }),
      }),
  };
  const files: StraightFiles = {
    of: (_data, _picks, run) => ({
      format: "0",
      from: {
        http: run.http,
        url: url.replace("127.0.0.1", with_.host ?? "127.0.0.1"),
        headers: { "user-agent": "test" },
      },
      as: "0.bin",
    }),
    isOwn: () => o.own === true,
    authorities: () => undefined,
    refusedWith: (status) => ({
      _tag: "engine_error",
      code: `refused_${status}`,
      class: { _tag: "reprobe" },
    }),
  };
  let done = 0;
  // The sizes it said its site named.
  const named = new Set<number>();
  // What its site's downloads leave it, and how often it said its site refuses several.
  const several = Effect.runSync(SubscriptionRef.make(4));
  let refusals = 0;
  const opened = Effect.gen(function* () {
    const inst = yield* overSeveral(inner, files).open({
      identity: { _tag: "anonymous" },
      route: with_.route ?? { _tag: "direct" },
    });
    const run: Run = {
      tools: with_.tool === null ? {} : { "aria2-next": with_.tool ?? tool },
      cacheDir: folder,
      scratch: tempFolder("scratch"),
      http: yield* HttpClient.HttpClient,
      spacing: constant<number | undefined>(undefined),
      rate: constant<number | undefined>(undefined),
      several: {
        get: SubscriptionRef.get(several),
        changes: SubscriptionRef.changes(several),
        refused: Effect.sync(() => void refusals++),
      },
    };
    const picks = [{ format: "0", parts: ["file"] }];
    return {
      inst,
      asked: { data: {}, picks, folder, holds: holdsIn(dataFolderFiles, folder), run },
    };
  });
  const fetch = (fresh = false) =>
    Effect.scoped(
      Effect.flatMap(opened, ({ inst, asked }) =>
        inst.fetch({
          ...asked,
          ...(fresh ? { fresh: true as const } : {}),
          ending: Effect.never,
          report: {
            progress: (p) =>
              Effect.sync(() => {
                done = p.done ?? 0;
                if (p.served !== undefined) named.add(p.served);
              }),
            notice: () => Effect.void,
            strategy: () => Effect.void,
            beganAgain: (why) => Effect.sync(() => void again.push(why)),
          },
        }),
      ),
    ).pipe(Effect.provide(layer));
  const continues = Effect.suspend(() =>
    Effect.scoped(
      Effect.flatMap(opened, ({ inst, asked }) => inst.continues!({ ...asked, newLink: true })),
    ).pipe(Effect.provide(layer)),
  );
  const kept = Effect.suspend(() =>
    Effect.map(holdsIn(dataFolderFiles, folder).kept("0"), (k) => k !== undefined),
  );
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
    continues,
    kept,
    with: with_,
    until,
    note,
    done: () => done,
    named,
    several,
    refusals: () => refusals,
    whole: (version = 0) => fs.readFileSync(path.join(folder, "0.bin")).equals(versions[version]!),
  };
};

describe.skipIf(without)("a large file by aria2-next", () => {
  it.live("comes over four connections, and whole", () =>
    Effect.gen(function* () {
      const t = setup();
      const [file] = yield* t.fetch();
      expect(file).toMatchObject({ format: "0", bytes: SIZE });
      expect(t.whole()).toBe(true);
      expect(t.link.peak).toBe(4);
      expect(t.done()).toBe(SIZE);
      expect([...t.named]).toEqual([SIZE]);
      expect(fs.readdirSync(t.folder)).toEqual(["0.bin"]);
    }),
  );

  // By this word the browser's own download of the file is given up.
  it.live("never says its site named the file's size where a page came in its place", () =>
    Effect.gen(function* () {
      const t = setup({ pageOnceSeen: true });
      yield* Effect.exit(t.fetch());
      expect(t.link.asked).toBeGreaterThan(1);
      expect([...t.named]).toEqual([]);
    }),
  );

  it.live("gives up connections while it runs, and takes them back", () =>
    Effect.gen(function* () {
      const t = setup({ rate: 1 << 20 });
      const open = (n: number) =>
        Effect.promise(async () => {
          while (t.link.open !== n) await new Promise((r) => setTimeout(r, 20));
        });
      // Begun beside another, so it gets more than it began with, too.
      yield* SubscriptionRef.set(t.several, 2);
      const fiber = yield* Effect.forkChild(t.fetch());
      yield* open(2);
      yield* SubscriptionRef.set(t.several, 1);
      yield* open(1);
      yield* SubscriptionRef.set(t.several, 3);
      yield* open(3);
      t.link.rate = 16 << 20;
      yield* Fiber.join(fiber);
      expect([t.whole(), t.again, t.others, t.refusals()]).toEqual([true, [], [], 0]);
      // Nothing it had was fetched again for it.
      expect(t.link.sent).toBeLessThan(SIZE * 1.05);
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

      // Though all but one byte is the same.
      const nearly = setup({ rate: 1 << 20 });
      yield* Fiber.interrupt(yield* nearly.until(SIZE / 4));
      Object.assign(nearly.link, { version: 2, rate: 16 << 20 });
      yield* nearly.fetch();
      expect([nearly.whole(2), nearly.again]).toEqual([true, ["another"]]);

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
      expect(yield* t.kept).toBe(true);
      expect(t.others).toEqual([]);
    }),
  );

  it.live("comes from a site that refuses several connections, and goes on there", () =>
    Effect.gen(function* () {
      const t = setup({ most: 1, rate: 2 << 20 });
      yield* Fiber.interrupt(yield* t.until(SIZE / 4));
      // Begun over one, aria2-next got on without the others by itself.
      expect(t.refusals()).toBe(0);
      t.link.rate = 16 << 20;
      yield* t.fetch();
      expect([t.whole(), t.link.peak, t.again, t.others]).toEqual([true, 1, [], []]);
      // It goes on over all at once, which ended it: the site's others needn't try.
      expect(t.refusals()).toBe(1);
      expect(t.link.sent).toBeLessThan(SIZE * 1.05);
    }),
  );

  it.live("goes on where each of its site's servers has a tag of its own", () =>
    Effect.gen(function* () {
      const t = setup({ servers: true, rate: 1 << 20 });
      yield* Fiber.interrupt(yield* t.until(SIZE / 4));
      const began = t.again.length;
      t.link.rate = 16 << 20;
      const before = t.link.sent;
      yield* t.fetch();
      expect([t.whole(), t.again.length, t.others]).toEqual([true, began, []]);
      expect(t.link.sent - before).toBeLessThan(SIZE * 0.95);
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
        "it can't get through where the other can": setup(
          {},
          { route: { _tag: "proxy", url: "http://127.0.0.1:9" } },
        ),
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

  it.live("keeps what it has past an outage, and a page where the file was", () =>
    Effect.gen(function* () {
      const t = setup({ rate: 1 << 20 });
      yield* Fiber.interrupt(yield* t.until(SIZE / 4));
      t.link.outage = "begins";
      t.link.rate = 16 << 20;
      yield* t.fetch();
      expect([t.whole(), t.again, t.others]).toEqual([true, [], []]);
      expect(t.link.sent).toBeLessThan(SIZE * 1.05);

      const gone = setup({ rate: 1 << 20 });
      const fiber = yield* gone.until(SIZE / 4);
      gone.link.page = true;
      expect(JSON.stringify(yield* Fiber.join(fiber))).toContain("refused_403");
      expect([gone.others, fs.existsSync(path.join(gone.folder, "0.bin"))]).toEqual([[], false]);
    }),
  );

  it.live("goes for another downloader's only once that one has a byte, and says so", () =>
    Effect.gen(function* () {
      const t = setup({ rate: 1 << 20 });
      yield* Fiber.interrupt(yield* t.until(SIZE / 4));
      Object.assign(t.with, { tool: null, otherRefused: true });
      expect(yield* Effect.flip(t.fetch())).toMatchObject({ code: "refused_410" });
      expect([yield* t.kept, t.again]).toEqual([true, []]);
      t.with.otherRefused = false;
      yield* t.fetch();
      expect([t.others, t.again]).toEqual([[""], ["cannot"]]);

      // A person's own first ends so that its link is asked again.
      const own = setup({ rate: 1 << 20 }, { own: true });
      yield* Fiber.interrupt(yield* own.until(SIZE / 4));
      own.with.tool = null;
      expect(yield* Effect.flip(own.fetch())).toMatchObject({ class: { _tag: "start_over" } });
      expect([yield* own.kept, yield* own.continues]).toEqual([true, "cannot"]);
      yield* own.fetch(true);
      expect(own.others).toEqual([""]);
    }),
  );

  it.live("is another downloader's once aria2-next got nothing at every one of some tries", () =>
    Effect.gen(function* () {
      const refused = setup({ rate: 1 << 20 });
      const broken = setup({ rate: 1 << 20 });
      for (const t of [refused, broken]) yield* Fiber.interrupt(yield* t.until(SIZE / 4));
      refused.link.looks = true;
      broken.with.tool = { ...tool, files: { "aria2-next": path.join(tool.dir, "none") } };
      for (const t of [refused, broken]) {
        for (let i = 0; i < 4; i++) {
          const e = yield* Effect.flip(t.fetch());
          // Its waits grow, and it may give up.
          expect(e).toMatchObject({ code: "network", class: { _tag: "backoff" } });
          expect(JSON.stringify(e)).not.toContain("after");
          expect([yield* t.kept, t.others]).toEqual([true, []]);
        }
        // Begun again or not, until the other one has a byte.
        t.with.otherRefused = true;
        for (const fresh of [false, true]) yield* Effect.flip(t.fetch(fresh));
        expect(yield* t.kept).toBe(true);
        expect(yield* t.continues).toBe("cannot");
        // A link at another host may serve it.
        t.link.looks = false;
        t.with.host = "localhost";
        expect(yield* t.continues).toBe("yes");
        delete t.with.host;
        t.with.otherRefused = false;
        yield* t.fetch();
        expect([t.others, t.again]).toEqual([[""], ["cannot"]]);
      }
    }),
  );

  it.live("goes through a proxy, whatever the environment says", () =>
    Effect.gen(function* () {
      const env = { no_proxy: process.env["no_proxy"], NO_PROXY: process.env["NO_PROXY"] };
      process.env["no_proxy"] = process.env["NO_PROXY"] = "127.0.0.1";
      const port = (proxy.address() as AddressInfo).port;
      const t = setup({}, { route: { _tag: "proxy", url: `http://127.0.0.1:${port}` } });
      yield* t.fetch();
      for (const [k, v] of Object.entries(env))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      expect([t.whole(), t.others]).toEqual([true, []]);
      // The adapter's own two looks, whose client here takes no proxy.
      expect(t.link.direct).toBe(2);
      expect(t.link.asked).toBeGreaterThan(t.link.direct);
    }),
  );
});

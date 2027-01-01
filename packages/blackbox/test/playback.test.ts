// A watch look-up's item played through the daemon's loopback server
// (ARCHITECTURE.md, Site pages, "Playback"; Security): the session that
// holds the look-up asks to play it and gets paths nobody else knows; they
// serve the manifest and the file with ranges, refuse a stranger's host,
// and end with the session.

import * as fs from "node:fs";
import * as http from "node:http";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { hello } from "@arroxy/client/node/connect";
import { RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

let site: fixture.Site;
let daemon: Daemon;
let data: string;

beforeAll(async () => {
  site = await fixture.start(
    [
      fixture.subtitled("w1"),
      { ...fixture.subtitled("w2"), expiresPlay: true },
      fixture.subtitled("w3"),
      fixture.item("w4"),
    ],
    { lists: [] },
  );
  data = tempFolder("data");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(data, "cli"), (s) =>
        s.call("edit", {
          batch: [
            {
              ref: { _tag: "setting", key: "route" },
              patch: { value: { _tag: "proxy", url: site.proxy } },
            },
          ],
        }),
      ),
    ),
  );
});

afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

// A GET with a header of our own, which `fetch` won't let us set (`Host`).
const getWith = (url: string, headers: Record<string, string>) =>
  new Promise<{ readonly status: number; readonly headers: http.IncomingHttpHeaders }>(
    (resolve, reject) => {
      const req = http.request(url, { headers }, (res) => {
        res.resume();
        resolve({ status: res.statusCode ?? 0, headers: res.headers });
      });
      req.on("error", reject);
      req.end();
    },
  );

// A window's session that holds a watch look-up of the item and plays it.
const watching = (id: string) =>
  Effect.gen(function* () {
    const window = yield* Scope.make();
    const port = (yield* hello(data, "cli")).loopback!.port;
    const a = yield* connect(data, "renderer").pipe(Scope.provide(window));
    const added = (yield* a.call("add", {
      inputs: [{ _tag: "link", url: fixture.link(id) }],
      choices: { itemOrList: "ask", "*": "ask", folder: tempFolder("out") },
      facts: { lookUp: true, holder: "watch" },
    })) as Obj;
    const ref = added["tasks"][0].ref as Obj;
    yield* a.call("wait", { ref });
    const addRef = { _tag: "add", key: (added["add"] as Obj)["key"] };
    const played = (yield* a.call("edit", { batch: [{ ref, patch: { play: true } }] })) as Obj;
    const report = played["results"][0] as Obj;
    expect(report["outcome"]).toBe("changed");
    const paths = report["playback"] as Obj;
    const first = (paths["manifest"] ?? paths["media"]) as string;
    return {
      a,
      ref,
      addRef,
      window,
      paths,
      id: /^\/play\/([0-9a-f]{32})\//.exec(first)![1]!,
      own: (p: string) => `http://127.0.0.1:${port}${p}`,
    };
  });

it.live(
  "plays a watch look-up, and a finished download's file, to the session that asked, with ranges, under an id no record shows, until the session ends",
  () =>
    Effect.gen(function* () {
      const { a, ref, window, paths, id, own } = yield* watching("w1");
      const watcher = yield* Scope.make();
      if (paths["manifest"] !== undefined) {
        const manifest = yield* Effect.promise(() => fetch(own(paths["manifest"])));
        expect(manifest.status).toBe(200);
        expect(yield* Effect.promise(() => manifest.text())).toContain("<MPD");
      }
      const media = `/play/${id}/media/0`;
      const ranged = yield* Effect.promise(() =>
        fetch(own(media), { headers: { Range: "bytes=0-15" } }),
      );
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get("content-range")).toMatch(/^bytes 0-15\/\d+$/);
      expect((yield* Effect.promise(() => ranged.arrayBuffer())).byteLength).toBe(16);

      expect(
        (yield* Effect.promise(() => fetch(own(`/play/${"0".repeat(32)}/media/0`)))).status,
      ).toBe(404);
      const status = (headers: Record<string, string>) =>
        Effect.promise(() => getWith(own(media), headers));
      // A name or a port that isn't this daemon's loopback server's is refused.
      expect((yield* status({ Host: "evil.test" })).status).toBe(421);
      expect((yield* status({ Host: "127.0.0.1:1" })).status).toBe(421);
      // Another page's origin is refused, and the renderer's gets CORS.
      expect((yield* status({ Origin: "http://evil.test" })).status).toBe(403);
      expect(
        (yield* status({ Origin: RENDERER_ORIGIN, Range: "bytes=0-0" })).headers,
      ).toMatchObject({
        "access-control-allow-origin": RENDERER_ORIGIN,
      });
      // Captions turned on arrive as WebVTT, the machine translation never offered.
      expect((paths["captions"] as ReadonlyArray<Obj>).map((c) => c["language"]).sort()).toEqual([
        "en",
        "en",
      ]);
      // The manual and the automatic English tracks are two paths, two texts.
      const tracks = paths["captions"] as ReadonlyArray<Obj>;
      expect(new Set(tracks.map((c) => c["path"])).size).toBe(2);
      const texts: Array<string> = [];
      for (const track of tracks) {
        const caption = yield* Effect.promise(() => fetch(own(track["path"])));
        expect(caption.status).toBe(200);
        expect(caption.headers.get("content-type")).toContain("text/vtt");
        texts.push(yield* Effect.promise(() => caption.text()));
      }
      expect(texts.every((t) => t.startsWith("WEBVTT"))).toBe(true);
      expect(texts.some((t) => t.includes("Welcome to the workshop."))).toBe(true);
      expect(texts.some((t) => t.includes("welcome to the workshop"))).toBe(true);
      expect(JSON.stringify(yield* a.call("get", { ref }))).not.toContain(id);

      const got = (yield* a.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("w4") }],
        choices: { itemOrList: "item", folder: tempFolder("out") },
      })) as Obj;
      const done = got["tasks"][0].ref as Obj;
      yield* a.call("wait", { ref: done });
      const result = ((yield* a.call("get", { ref: done })) as Obj)["result"].ref as Obj;
      const { files } = (yield* a.call("get", { ref: result })) as Obj;
      const file = (files as ReadonlyArray<Obj>).find((f) => f["output"] === "media")!;
      const play = (yield* a.call("edit", {
        batch: [{ ref: result, patch: { play: true } }],
      })) as Obj;
      const fromDisk = play["results"][0].playback.media as string;
      const whole = yield* Effect.promise(() => fetch(own(fromDisk)));
      expect(Buffer.from(yield* Effect.promise(() => whole.arrayBuffer()))).toEqual(
        fs.readFileSync(file["path"] as string),
      );

      const b = yield* connect(data, "cli").pipe(Scope.provide(watcher));
      const seen = yield* Deferred.make<void>();
      const left = yield* Deferred.make<void>();
      const reading = yield* Effect.forkChild(
        b.watch({ of: ref }).pipe(
          Stream.runForEach((e) => {
            const event = e as Obj;
            return event["_tag"] === "record"
              ? Deferred.succeed(seen, undefined)
              : event["_tag"] === "left"
                ? Deferred.succeed(left, undefined)
                : Effect.void;
          }),
        ),
      );
      yield* Deferred.await(seen);
      yield* Scope.close(window, Exit.void);
      yield* Deferred.await(left);
      for (const ended of [media, fromDisk])
        expect((yield* Effect.promise(() => fetch(own(ended)))).status).toBe(404);
      yield* Fiber.interrupt(reading);
      yield* Scope.close(watcher, Exit.void);
    }),
);

it.live(
  "plays on from a new probe, under the same id, when the site refuses the played file's URL as expired",
  () =>
    Effect.gen(function* () {
      const { window, id, own } = yield* watching("w2");
      const probes = () => site.requests.filter((r) => r === "GET /item/w2").length;
      const before = probes();
      const ranged = yield* Effect.promise(() =>
        fetch(own(`/play/${id}/media/0`), { headers: { Range: "bytes=0-15" } }),
      );
      expect(ranged.status).toBe(206);
      expect((yield* Effect.promise(() => ranged.arrayBuffer())).byteLength).toBe(16);
      // The refused read made the task probe the item once more, no more.
      expect(probes() - before).toBe(1);
      yield* Scope.close(window, Exit.void);
    }),
);

it.live("Download after playing starts from the played look-up's offer with no second probe", () =>
  Effect.gen(function* () {
    const { a, ref, addRef, window, id, own } = yield* watching("w3");
    const probes = () => site.requests.filter((r) => r === "GET /item/w3").length;
    expect(probes()).toBe(1);
    const record = (yield* a.call("get", { ref: addRef })) as Obj;
    const accept = (record["actions"] as ReadonlyArray<Obj>).find((x) => x["code"] === "accept")!;
    const { _tag, ...payload } = accept["call"] as Obj;
    yield* a.call(_tag as string, payload);
    yield* a.call("wait", { ref });
    // The download took the played look-up's offer: it fetched the file and
    // asked the site about the item no second time.
    expect(site.requests).toContain("GET /item/w3/file");
    expect(probes()).toBe(1);
    // What is playing goes on while it downloads.
    const playing = yield* Effect.promise(() =>
      fetch(own(`/play/${id}/media/0`), { headers: { Range: "bytes=0-15" } }),
    );
    expect(playing.status).toBe(206);
    yield* Scope.close(window, Exit.void);
  }),
);

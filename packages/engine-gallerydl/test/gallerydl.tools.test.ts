// The real gallery-dl through the adapter, on the deny proxy's route,
// against the fixture site's direct links, which gallery-dl's `directlink`
// takes: what the adapter makes of the tool's own output, a fetch into its
// folder that keeps a whole file on a second run, and a file the site no
// longer has.  Only CI and the arroxy dev sandbox run it, never a
// developer's own computer, since gallery-dl is a downloaded binary:
// `ARROXY_DEV_TOOLS` names the dev tools cache that `scripts/tools/build.ts`
// made.  Without it the suite fails, never skips.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import type { Readable } from "node:stream";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect, Layer, Sink, Stream, SubscriptionRef } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type { ProbeReport } from "@arroxy/engine/downloader";
import { type Run, Spawner, type ToolRef } from "@arroxy/engine/values";
import * as fixture from "@arroxy/fixture-site/site";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { gallerydl } from "../src/gallerydl.ts";

let gdlRef: ToolRef;
let site: fixture.Site;
const photo = fixture.contentOf("photo", 8192);
const older = fixture.contentOf("older", 8192);
// Minutes long at the rate the test of the speed limit holds it to.
const large = fixture.contentOf("large", 1_000_000);
const olderLarge = fixture.contentOf("older", 1_000_000);
const longerLarge = fixture.contentOf("longer", 3_000_000);
// With `.part`, 255 bytes.
const longest = `${"p".repeat(246)}.jpg`;

beforeAll(async () => {
  gdlRef = await unpackDevTool("gallery-dl", tempFolder("gallery-dl"));
  const media = tempFolder("media");
  fs.writeFileSync(path.join(media, "photo.jpg"), photo);
  fs.writeFileSync(path.join(media, longest), photo);
  fs.writeFileSync(path.join(media, "large.jpg"), large);
  site = await fixture.start([], { media });
});
afterAll(() => site?.close());

const linesOf = (r: Readable) =>
  Stream.fromAsyncIterable(readline.createInterface({ input: r, crlfDelay: Infinity }), () => {
    throw new Error("unreadable output");
  });
// Called with a run's arguments as it starts.
let starting: (args: ReadonlyArray<string>) => void = () => {};
// A plain spawner for the test: each process lives as long as its scope.
const spawner = Layer.succeed(Spawner, {
  spawn: (c) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        starting(c.args);
        const file = c.tool.files[c.file ?? Object.keys(c.tool.files)[0]!]!;
        const p = spawn(file, [...c.args], {
          cwd: c.cwd,
          env: { ...process.env, ...c.env },
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });
        p.on("error", () => {});
        return p;
      }),
      (p) =>
        Effect.sync(() => {
          if (p.exitCode === null) p.kill();
        }),
    ).pipe(
      Effect.map((p) => ({
        stdin: Sink.drain,
        stdout: linesOf(p.stdout),
        stderr: linesOf(p.stderr),
        exit: Effect.callback<number>((resume) => {
          if (p.exitCode !== null) resume(Effect.succeed(p.exitCode));
          else p.once("close", (code) => resume(Effect.succeed(code ?? 1)));
        }),
      })),
    ),
});

const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
const runOf = (): Run => ({
  tools: { "gallery-dl": gdlRef },
  http: undefined as never,
  cacheDir: tempFolder("cache"),
  // As under a user name in any script: a tool opens its links' file there.
  scratch: tempFolder("Олена 写真"),
  spacing: unset,
  rate: unset,
});
const progress: Array<unknown> = [];
const report: ProbeReport = {
  progress: (p) => Effect.sync(() => void progress.push(p)),
  notice: () => Effect.void,
  strategy: () => Effect.void,
  waiting: () => Effect.void,
  requests: () => Effect.void,
  list: () => Effect.void,
  entries: () => Effect.succeed("enough"),
};
const via = <A, E>(e: Effect.Effect<A, E, any>) =>
  e.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(spawner, NodeFileSystem.layer)),
  ) as Effect.Effect<A, E>;

it.effect(
  "probes a direct image link into one image part and fetches it into a folder named in any script, keeping it on a second run",
  () =>
    via(
      Effect.gen(function* () {
        const inst = yield* gallerydl.open({
          identity: { _tag: "anonymous" },
          route: { _tag: "proxy", url: site.proxy },
        });
        const run = runOf();
        // Walked, as the core probes a link that may be a list.
        const probed = yield* inst.probe({
          link: fixture.mediaLink("photo.jpg"),
          run,
          report,
          walk: { filters: [] },
        });
        if (probed._tag !== "probed") return expect.unreachable();
        expect(probed.probed.offer).toMatchObject({
          link: fixture.mediaLink("photo.jpg"),
          catalog: { title: "photo" },
          parts: [{ id: "image:1", kind: "image" }],
          formats: [{ id: "1", carries: ["image:1"], container: "jpg" }],
        });
        // Bug: gallery-dl printed the file's path in Windows' ANSI code page,
        // which turns a letter it lacks into `?`, so the fetch looked for a
        // file at `…\??????????\…` and backed off for good.
        // Two scripts, so no single-byte code page holds every letter.
        const folder = path.join(tempFolder("work"), "Зображення 写真");
        fs.mkdirSync(folder);
        const fetch = inst.fetch({
          data: probed.probed.data,
          picks: [{ format: "1", parts: ["image:1"] }],
          folder,
          run,
          ending: Effect.never,
          report,
        });
        const first = yield* fetch;
        expect(first).toEqual([{ format: "1", parts: ["image:1"], path: expect.any(String) }]);
        expect(fs.realpathSync(path.dirname(first[0]!.path))).toBe(fs.realpathSync(folder));
        expect(new Uint8Array(fs.readFileSync(first[0]!.path))).toEqual(photo);
        const served = site.requests.filter((r) => r.startsWith("GET /media/photo.jpg")).length;
        // Whole already: kept, not fetched again.
        expect(yield* fetch).toEqual(first);
        expect(site.requests.filter((r) => r.startsWith("GET /media/photo.jpg")).length).toBe(
          served,
        );
      }),
    ),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  // From 64 KB before the end of what is kept, which gallery-dl's add-on compares.
  ["goes on from", "its own first half", "large.jpg", large, large, " bytes=434464-"],
  ["never joins", "the first half of another version", "photo.jpg", older, photo, ""],
  ["never joins", "the same under the longest name a drive takes", longest, older, photo, ""],
] as const)("%s a file whose stopped download left %s", ([, , name, before, whole, range]) =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const http = yield* Effect.gen(function* () {
        return yield* HttpClient.HttpClient;
      }).pipe(
        Effect.provide(
          NodeHttpClient.layerUndiciNoDispatcher.pipe(
            Layer.provide(
              Layer.succeed(NodeHttpClient.Dispatcher, new Undici.ProxyAgent(site.proxy)),
            ),
          ),
        ),
      );
      const run = { ...runOf(), http };
      const probed = yield* inst.probe({ link: fixture.mediaLink(name), run, report });
      if (probed._tag !== "probed") return expect.unreachable();
      const folder = tempFolder("work");
      fs.writeFileSync(path.join(folder, `${name}.part`), before.subarray(0, before.length >> 1));
      const fetched = yield* inst.fetch({
        data: probed.probed.data,
        picks: [{ format: "1", parts: ["image:1"] }],
        folder,
        run,
        ending: Effect.never,
        report,
      });
      expect(Buffer.compare(fs.readFileSync(fetched[0]!.path), whole)).toBe(0);
      // The adapter's own requests name the end of what they ask for.
      const asked = site.requests.filter((r) => !/ bytes=\d+-\d+$/.test(r));
      expect(asked.at(-1)).toBe(`GET /media/${name}${range}`);
    }),
  ),
);

// Bug: where a site serves gallery-dl and refuses Arroxy's check, the rest of a
// new version of the same size was joined to what was kept of the old one.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  ["that changed meanwhile, its size the same, comes whole", olderLarge, true],
  ["that is another, shorter one now comes whole", longerLarge, true],
  ["that didn't change goes on from what is kept", large, false],
] as const)("at a site that refuses Arroxy's check, a stopped file %s", ([, before, changed]) =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const http = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 403 }))),
      );
      const run = { ...runOf(), http };
      const file = "/media/large.jpg";
      yield* Effect.addFinalizer(() => Effect.sync(() => site.behave(file)));
      const probed = yield* inst.probe({ link: fixture.mediaLink("large.jpg"), run, report });
      if (probed._tag !== "probed") return expect.unreachable();
      const folder = tempFolder("work");
      const fetch = inst.fetch({
        data: probed.probed.data,
        picks: [{ format: "1", parts: ["image:1"] }],
        folder,
        run,
        ending: Effect.never,
        report,
      });
      site.misbehave(file, { _tag: "change", bytes: before });
      site.misbehave(file, { _tag: "drop", at: before.length >> 1 });
      yield* Effect.flip(fetch);
      const kept = fs.statSync(path.join(folder, "large.jpg.part")).size;
      expect(kept).toBeGreaterThan(100_000);
      site.behave(file);
      // Refused once, the check waits for a look-up.
      expect(yield* Effect.flip(fetch)).toMatchObject({ class: { _tag: "reprobe" } });
      const from = site.requests.length;
      const fetched = yield* fetch;
      expect(Buffer.compare(fs.readFileSync(fetched[0]!.path), large)).toBe(0);
      const asked = site.requests.slice(from);
      // From 64 KB before the end of what is kept, which it compares.
      expect(asked[0]).toBe(`GET ${file} bytes=${kept - 65_536}-`);
      expect(asked.at(-1)).toBe(changed ? `GET ${file}` : asked[0]);
    }),
  ),
);

// Let go once gallery-dl says that its share holds it back: only one that hears
// of its new share ends in time.
it.live("a running download follows its share of the speed limit as it changes", () =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const run = runOf();
      const probed = yield* inst.probe({ link: fixture.mediaLink("large.jpg"), run, report });
      if (probed._tag !== "probed") return expect.unreachable();
      const share = yield* SubscriptionRef.make<number | undefined>(2_000);
      const fetched = yield* inst.fetch({
        data: probed.probed.data,
        picks: [{ format: "1", parts: ["image:1"] }],
        folder: tempFolder("work"),
        run: {
          ...run,
          rate: { get: SubscriptionRef.get(share), changes: SubscriptionRef.changes(share) },
        },
        ending: Effect.never,
        report: {
          ...report,
          used: ({ waited }) => (waited ? SubscriptionRef.set(share, undefined) : Effect.void),
        },
      });
      expect(yield* SubscriptionRef.get(share)).toBeUndefined();
      expect(new Uint8Array(fs.readFileSync(fetched[0]!.path))).toEqual(large);
    }),
  ),
);

it.effect("what a stopped download left is kept while its file can't be had", () =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      // As on a network with a sign-in page of its own.
      const http = HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: Object.assign(new Error("self-signed certificate"), {
                code: "DEPTH_ZERO_SELF_SIGNED_CERT",
              }),
            }),
          }),
        ),
      );
      const run = { ...runOf(), http };
      const probed = yield* inst.probe({ link: fixture.mediaLink("removed.jpg"), run, report });
      if (probed._tag !== "probed") return expect.unreachable();
      const folder = tempFolder("work");
      fs.writeFileSync(path.join(folder, "removed.jpg.part"), photo.subarray(0, 4096));
      const { data } = probed.probed;
      const picks = [{ format: "1", parts: ["image:1"] }];
      const fetch = inst.fetch({
        data,
        picks,
        folder,
        run,
        ending: Effect.never,
        report,
      });
      // It is looked up again, which fails by itself on such a network.
      expect(yield* Effect.flip(fetch)).toMatchObject({
        code: "connection",
        class: { _tag: "reprobe" },
      });
      expect(new Uint8Array(fs.readFileSync(path.join(folder, "removed.jpg.part")))).toEqual(
        photo.subarray(0, 4096),
      );
    }),
  ),
);

// gallery-dl exits 0 on an empty file, as it does over a link that holds nothing.
it.effect(
  "a links' file gallery-dl finds empty is a failure to try again, never an empty link",
  () =>
    via(
      Effect.gen(function* () {
        const inst = yield* gallerydl.open({
          identity: { _tag: "anonymous" },
          route: { _tag: "proxy", url: site.proxy },
        });
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            starting = (args) => fs.writeFileSync(args[args.indexOf("--input-file") + 1]!, "");
          }),
          () => Effect.sync(() => void (starting = () => {})),
        );
        const link = fixture.mediaLink("photo.jpg");
        expect(yield* Effect.flip(inst.probe({ link, run: runOf(), report }))).toMatchObject({
          code: "write",
          class: { _tag: "backoff" },
        });
      }),
    ),
);

it.effect("a file the site no longer has fails its fetch as gone", () =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const run = runOf();
      const link = fixture.mediaLink("removed.jpg");
      const probed = yield* inst.probe({ link, run, report });
      if (probed._tag !== "probed") return expect.unreachable();
      const failed = yield* Effect.flip(
        inst.fetch({
          data: probed.probed.data,
          picks: [{ format: "1", parts: ["image:1"] }],
          folder: tempFolder("work"),
          run,
          ending: Effect.never,
          report,
        }),
      );
      expect(failed).toEqual({ _tag: "gone" });
    }),
  ),
);

// The profile extractor makes no request itself: it hands on the listing the
// adapter names, and only a listing gallery-dl still has asks the site.  One it
// dropped, as 1.32.20 and 1.32.21 did X's `timeline`, ends the walk with nothing
// asked, which reads as a profile with no posts.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  { link: "https://x.com/jo", host: /(?:^|\.)x\.com$/ },
  { link: "https://www.instagram.com/jo/", host: /(?:^|\.)instagram\.com$/ },
  { link: "https://www.deviantart.com/jo", host: /(?:^|\.)deviantart\.com$/ },
  {
    link: "https://bsky.app/profile/jo.bsky.social",
    host: /(?:^|\.)bsky\.(?:app|social|network)$/,
  },
  { link: "https://www.tiktok.com/@jo", host: /(?:^|\.)tiktok\.com$/ },
])("a profile's look-up asks its site for posts: $link", ({ link, host }) =>
  via(
    Effect.gen(function* () {
      const inst = yield* gallerydl.open({
        identity: { _tag: "anonymous" },
        route: { _tag: "proxy", url: site.proxy },
      });
      const before = site.denied.length;
      yield* Effect.exit(inst.probe({ link, run: runOf(), report, walk: { filters: [] } }));
      expect(site.denied.slice(before)).toContainEqual(expect.stringMatching(host));
    }),
  ),
);

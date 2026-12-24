// The real yt-dlp looks up a page, signed in there, that shows another
// site's video: the adapter names the video's link where the run stopped, and
// no other host gets the page's cookies, whether the page shows it, sends the
// run there or is on another host itself.  Every request goes to a proxy the
// test runs, which refuses each tunnel, so none leaves this computer.  Only CI
// and the arroxy dev sandbox run it, never a developer's own computer, since
// yt-dlp is a downloaded binary: `ARROXY_DEV_TOOLS` names the dev tools cache
// that `scripts/tools/build.ts` made.  Without it the suite fails, never skips.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer, Stream } from "effect";
import type { HttpClient } from "effect/http";
import type { ProbeReport } from "@arroxy/engine/downloader";
import type { Run, ToolRef } from "@arroxy/engine/values";
import { ytdlp } from "../src/ytdlp.ts";
import { spawner, tempFolder, unpackTool } from "./tools.ts";

const shows = `<html><head><title>Post</title></head><body>
  <iframe src="https://www.youtube.com/embed/aBcDeFgHiJk"></iframe></body></html>`;
// What the proxy was asked: each host, with the cookies sent to it.
let seen: Array<readonly [host: string, cookies: string | undefined]> = [];
const proxy = http.createServer((req, res) => {
  const { host, pathname } = new URL(req.url!);
  seen.push([host, req.headers.cookie]);
  if (pathname === "/moved") {
    res.writeHead(302, { location: "http://other.test/post" }).end();
    return;
  }
  res.writeHead(200, { "content-type": "text/html" }).end(req.method === "HEAD" ? "" : shows);
});
proxy.on("connect", (req, socket) => {
  seen.push([req.url!.replace(/:443$/, ""), req.headers.cookie]);
  socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
});

let ytdlpRef: ToolRef;
beforeAll(async () => {
  ytdlpRef = await unpackTool("yt-dlp");
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
});
afterAll(() => void proxy.close());

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["post", "moved"])(
  "a look-up of a signed-in page at /%s stops at the video it shows, whose site and any other host get none of the page's cookies",
  (at) =>
    Effect.gen(function* () {
      seen = [];
      const unset = { get: Effect.succeed(undefined), changes: Stream.empty };
      const cookies = path.join(tempFolder("cookies"), "cookies.txt");
      fs.writeFileSync(
        cookies,
        "# Netscape HTTP Cookie File\n.page.test\tTRUE\t/\tFALSE\t4102444800\tsid\tpages-own\n",
      );
      const run: Run = {
        cookies: { file: cookies },
        tools: {
          "yt-dlp": ytdlpRef,
          "js-runtime": {
            tool: "js-runtime",
            version: process.versions.node,
            dir: path.dirname(process.execPath),
            files: { node: process.execPath },
          },
        },
        cacheDir: tempFolder("cache"),
        scratch: tempFolder("scratch"),
        http: {} as HttpClient.HttpClient, // the adapter makes no request of its own
        spacing: unset,
        rate: unset,
      };
      const report: ProbeReport = {
        progress: () => Effect.void,
        notice: () => Effect.void,
        strategy: () => Effect.void,
        waiting: () => Effect.void,
        requests: () => Effect.void,
        list: () => Effect.void,
        entries: () => Effect.succeed("more" as const),
      };
      const inst = yield* ytdlp.open({
        identity: { _tag: "signed_in", site: "page.test" },
        route: { _tag: "proxy", url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` },
      });
      const failed = yield* Effect.flip(
        inst.probe({ link: `http://page.test/${at}`, run, report }),
      );
      expect(failed).toMatchObject({
        stoppedAt: expect.stringMatching(/^https:\/\/www\.youtube\.com\/.*aBcDeFgHiJk/),
      });
      expect(new Set(seen.map(([host]) => host))).toEqual(
        new Set(["page.test", ...(at === "moved" ? ["other.test"] : []), "www.youtube.com"]),
      );
      for (const [host, sent] of seen)
        expect([host, sent]).toEqual([host, host === "page.test" ? "sid=pages-own" : undefined]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeFileSystem.layer, spawner))),
);

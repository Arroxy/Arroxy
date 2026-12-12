// A post of several images over the wire, through the fixture site's
// downloader: one result, a file per image in the post's order,
// as Library names a result's several files.  gallery-dl's own reading of
// posts is tested in engine-gallerydl, against the real tool there and in
// gallery.tools.test.ts.

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

let site: fixture.Site;
let daemon: Daemon;
let data: string;

const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;

beforeAll(async () => {
  // More than nine images, so a name's order is not the post's, with a
  // file attached second, as an artist's post comes.
  const p1 = fixture.post("p1", 11);
  site = await fixture.start([
    {
      ...p1,
      formats: [
        p1.formats[0]!,
        {
          id: "att",
          ext: "zip",
          type: "application/zip",
          bytes: fixture.contentOf("p1-att", 4096),
        },
        ...p1.formats.slice(1),
      ],
    },
  ]);
  data = tempFolder("data");
  daemon = startDaemon(data);
  await daemon.next("ready");
  await Effect.runPromise(
    call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    }),
  );
});
afterAll(async () => {
  daemon.process.kill("SIGTERM");
  await daemon.exited;
  await site.close();
});

it.live(
  "a post's images and its attached file arrive as one result, a file each in the post's order",
  () =>
    Effect.gen(function* () {
      const folder = tempFolder("out");
      const added = yield* call("add", {
        inputs: [{ _tag: "link", url: fixture.link("p1") }],
        choices: { folder },
      });
      const ref = added["tasks"][0].ref as Obj;
      yield* call("wait", { ref });
      const record = yield* call("get", { ref });
      expect(record["state"]["_tag"]).toBe("done");
      const media = (record["outputs"] as ReadonlyArray<Obj>).find((o) => o["output"] === "media")!;
      // The post's first image under the result's name, each next one
      // numbered after it.
      const byName = new Map(
        (media["files"] as ReadonlyArray<string>).map((f) => [path.basename(f), f] as const),
      );
      // As served takes the attached file too, numbered in its place.
      const files = ["p1-1", "p1-att", ...Array.from({ length: 10 }, (_, i) => `p1-${i + 2}`)];
      const names = files.map(
        (f, i) => `Post p1 [p1]${i === 0 ? "" : ` ${i + 1}`}.${f === "p1-att" ? "zip" : "jpg"}`,
      );
      expect([...byName.keys()].sort()).toEqual([...names].sort());
      names.forEach((name, i) =>
        expect(new Uint8Array(fs.readFileSync(byName.get(name)!))).toEqual(
          fixture.contentOf(files[i]!, 4096),
        ),
      );
    }),
);

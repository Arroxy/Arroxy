// gallery-dl run by the daemon, as the app runs it (only in the arroxy dev
// sandbox and on CI, from the dev tools cache `ARROXY_DEV_TOOLS` names): a
// direct link to an image, which only gallery-dl claims, set up from the
// manifest, probed, fetched and delivered as the image it is.  A file
// the site no longer has is tested against the real tool in
// engine-gallerydl's tools test.  Which downloader a link goes to is
// tested in process (core/test/sites.test.ts); the adapter's mapping
// against the real tool in engine-gallerydl's tools test.

import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { devToolsFolder } from "@arroxy/os/devTools";
import { type Daemon, startDaemon, tempFolder } from "./daemon.ts";

type Obj = { readonly [k: string]: any };

const cache = devToolsFolder();
let site: fixture.Site;
let daemon: Daemon;
let data: string;
const photo = fixture.contentOf("photo", 8192);

const call = (method: string, payload: unknown) =>
  Effect.scoped(
    Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload)),
  ) as Effect.Effect<Obj, unknown, never>;

// Adds one link, waits for its task to end, and returns its record and
// the folder it delivered into.
const download = (url: string) =>
  Effect.gen(function* () {
    const folder = tempFolder("out");
    const added = yield* call("add", { inputs: [{ _tag: "link", url }], choices: { folder } });
    const ref = added["tasks"][0].ref as Obj;
    yield* call("wait", { ref });
    return { record: yield* call("get", { ref }), folder };
  });

beforeAll(async () => {
  if (cache === undefined)
    throw new Error(
      "ARROXY_DEV_TOOLS is unset: these journeys run in the arroxy dev sandbox and on CI",
    );
  const media = tempFolder("media");
  fs.writeFileSync(path.join(media, "photo.jpg"), photo);
  fs.writeFileSync(path.join(media, "warm.jpg"), photo);
  site = await fixture.start([], { media, tools: cache });
  data = tempFolder("data");
  daemon = startDaemon(data, ["--tools", cache]);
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
  // The daemon sets gallery-dl up when a step first needs it, which on
  // Windows takes longer than a journey may: one download pays for it here.
  const warm = await Effect.runPromise(download(fixture.mediaLink("warm.jpg")));
  if (warm.record["state"]["_tag"] !== "done")
    throw new Error(
      `the warm-up didn't finish: ${JSON.stringify(warm.record["state"]["failure"])}`,
    );
});
afterAll(async () => {
  daemon?.process.kill("SIGTERM");
  await daemon?.exited;
  await site?.close();
});

it.live("a direct link to an image goes to gallery-dl and arrives as that image", () =>
  Effect.gen(function* () {
    const { record, folder } = yield* download(fixture.mediaLink("photo.jpg"));
    expect(record["state"]["_tag"]).toBe("done");
    const files = fs.readdirSync(folder);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^photo.*\.jpg$/);
    expect(new Uint8Array(fs.readFileSync(path.join(folder, files[0]!)))).toEqual(photo);
    expect(site.requests).toContain("GET /media/photo.jpg");
  }),
);

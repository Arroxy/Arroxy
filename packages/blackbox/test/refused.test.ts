// The sites Arroxy refuses, as an install ships them: the
// manifest a build carries, read by the daemon at its start, keeps a link
// at a refused site from becoming a task, over the contract; and a newer
// manifest the daemon fetches stops a download already running at a site
// it newly refuses.  What else a refusal does is tested in process
// (packages/core/test).

import * as fs from "node:fs";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import * as fixture from "@arroxy/fixture-site/site";
import { encodeList } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { startDaemon, tempFolder } from "./daemon.ts";

const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runPromise(e);

const keys = generateKeys();
// A signed tools list refusing `refused`, naming `hosts`, written into
// `folder` as a build ships it, or as a newer one is published beside it.
const writeList = (
  folder: string,
  sequence: number,
  refused: ReadonlyArray<string>,
  hosts: ReadonlyArray<string> = [],
) => {
  const list = encodeList({
    format: 1,
    sequence,
    expires: "2099-01-01T00:00:00Z",
    hosts,
    consentRegions: [],
    extensionStores: [],
    tools: {},
    refused,
    orders: {},
  });
  fs.writeFileSync(path.join(folder, "manifest.json"), list);
  fs.writeFileSync(path.join(folder, "manifest.json.sig"), sign(list, keys.privateKey));
  fs.writeFileSync(path.join(folder, "manifest.pub"), keys.publicKey);
};

it("refuses a link at a site its built-in manifest names, and takes the rest", async () => {
  const tools = tempFolder("tools-source");
  writeList(tools, 1, ["refused\\.test/drm/"]);
  const data = tempFolder("data");
  const daemon = startDaemon(data, ["--tools", tools]);
  await daemon.next("ready");
  const call = (method: string, payload: unknown) =>
    run(
      Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;
  const inputs = [
    { _tag: "link", url: "https://refused.test/drm/film" },
    { _tag: "link", url: "https://refused.test/free/film" },
  ];
  const added = await call("add", { inputs, want: "paused" });
  expect(added["tasks"]).toHaveLength(1);
  expect(added["skipped"]).toMatchObject([
    {
      code: "ignored_input",
      params: { reason: { code: "site_refused", params: { site: "refused.test" } } },
      path: ["inputs", 0],
    },
  ]);
  await run(stop(data, "cli"));
  expect(await daemon.exited).toBe(0);
});

it("a newer manifest that refuses a site stops the download running there", async () => {
  const built = tempFolder("tools-source");
  // The build's list names the site's tools folder as its host.
  writeList(built, 1, [], [fixture.toolsLink("manifest.json").replace(/\/manifest\.json$/, "")]);
  const published = tempFolder("tools-published");
  writeList(published, 2, ["fixture\\.test/item/doomed"]);
  // The download stalls a quarter of the way in, and the newer list after
  // its first byte, so the list arrives while the download runs.
  const site = await fixture.start([fixture.item("doomed", 1024 * 1024, 256 * 1024)], {
    tools: published,
  });
  site.misbehave("/tools/manifest.json", { _tag: "stall", at: 1 });
  const data = tempFolder("data");
  const out = tempFolder("out");
  const call = (method: string, payload: unknown) =>
    run(
      Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;
  try {
    // The route goes through the site's proxy from the start, when the
    // daemon fetches the newer list.
    const first = startDaemon(data);
    await first.next("ready");
    await call("edit", {
      batch: [
        {
          ref: { _tag: "setting", key: "route" },
          patch: { value: { _tag: "proxy", url: site.proxy } },
        },
      ],
    });
    await run(stop(data, "cli"));
    await first.exited;

    const daemon = startDaemon(data, ["--tools", built]);
    await daemon.next("ready");
    await site.reached("/tools/manifest.json");
    const added = await call("add", {
      inputs: [{ _tag: "link", url: fixture.link("doomed") }],
      choices: { folder: out },
    });
    await site.stalled("doomed");
    site.unstall("/tools/manifest.json");

    const ended = await call("wait", { ref: added["tasks"][0].ref });
    expect(ended["groups"][0].key).toEqual({ state: "failed", failure: "site_refused" });
    const task = await call("get", { ref: added["tasks"][0].ref });
    expect(task["state"]).toMatchObject({
      failure: { code: "site_refused", params: { site: "fixture" } },
    });
    await run(stop(data, "cli"));
    expect(await daemon.exited).toBe(0);
  } finally {
    await site.close();
  }
});

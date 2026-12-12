// The yt-dlp tool Arroxy builds carries Arroxy's site-proof provider
// (plugin/), and the real yt-dlp loads it from the folder the engine
// names.  yt-dlp asks a provider only inside its YouTube extractor, which
// the deny proxy keeps off the network, so this proves the provider loads,
// not the ask itself: the engine's side of the exchange is tested on a fake
// yt-dlp (ytdlp.test.ts), and the whole exchange only against YouTube.  Only
// CI and the arroxy dev sandbox run it (tools.ts).

import { spawn } from "node:child_process";
import * as readline from "node:readline";
import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import type { ToolRef } from "@arroxy/engine/values";
import * as fixture from "@arroxy/fixture-site/site";
import { tempFolder, unpackTool } from "./tools.ts";

let site: fixture.Site;
let ytdlp: ToolRef;

beforeAll(async () => {
  ytdlp = await unpackTool("yt-dlp");
  site = await fixture.start([]);
});
afterAll(() => site.close());

// yt-dlp prints its providers as its YouTube extractor starts, before any
// request; it is stopped there, since the deny proxy's refusals would only
// set it retrying.
const providersLine = (args: ReadonlyArray<string>) =>
  new Promise<string | undefined>((resolve) => {
    const p = spawn(ytdlp.files["yt-dlp"]!, args, {
      env: { PATH: "/usr/bin:/bin", ...ytdlp.env },
      stdio: ["ignore", "ignore", "pipe"],
    });
    readline.createInterface({ input: p.stderr }).on("line", (l) => {
      if (!l.includes("PO Token Providers:")) return;
      resolve(l);
      p.kill();
    });
    p.on("exit", () => resolve(undefined));
  });

it("loads Arroxy's site-proof provider from the folder its build names", async () => {
  const plugin = ytdlp.files["site-proof"];
  expect(plugin).toBeDefined();
  const providers = await providersLine([
    "--ignore-config",
    "--no-plugin-dirs",
    "--plugin-dirs",
    path.resolve(plugin!, "../../../.."),
    "--no-update",
    "--proxy",
    site.proxy,
    "--cache-dir",
    tempFolder("yt-dlp-cache"),
    "-v",
    "--simulate",
    "https://www.youtube.com/watch?v=aBcDeFgHiJk",
  ]);
  expect(providers).toContain("ArroxySiteProof-1 (external)");
});

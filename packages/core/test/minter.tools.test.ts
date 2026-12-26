// The real `bgutils` minter, as the build makes it, run by Sites' minters on
// the core's own spawner against the fixture site's BotGuard (fixture-site,
// botguard.ts), every request it needs made on a route through the deny
// proxy: jsdom runs Google's kind of interpreter, with the window as its
// global as YouTube's needs, the relay carries each request on the route,
// and the proof comes back for the binding asked.
// Only CI and the arroxy dev sandbox run it, from the dev tools cache
// `ARROXY_DEV_TOOLS` names; without it the suite fails, never skips.

import * as path from "node:path";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import { Spawner, type ToolRef } from "@arroxy/engine/values";
import * as fixture from "@arroxy/fixture-site/site";
import { tempFolder } from "@arroxy/dev/temp";
import { unpackDevTool } from "@arroxy/dev/tools";
import { makeMinters } from "../src/minter.ts";
import { makeSpawner } from "../src/spawner.ts";
import { openFresh } from "./fresh.ts";

let site: fixture.Site;
let bgutils: ToolRef;
// The test's own Node, as the daemon's binary in Node mode would run it.
const js: ToolRef = {
  tool: "js-runtime",
  version: process.version,
  dir: path.dirname(process.execPath),
  files: { node: process.execPath },
};

beforeAll(async () => {
  bgutils = await unpackDevTool("bgutils", tempFolder("bgutils"));
  site = await fixture.start([]);
});
afterAll(() => site.close());

it.effect(
  "the real minter runs the site's BotGuard through the route and mints a proof for the binding asked",
  () =>
    Effect.gen(function* () {
      const db = yield* openFresh(tempFolder("minter-db"));
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const spawner = Layer.succeed(Spawner, makeSpawner(db.sql));
      // The route, as Sites makes its client: through the deny proxy.
      const dispatcher = new Undici.ProxyAgent(site.proxy);
      yield* Effect.addFinalizer(() => Effect.promise(() => dispatcher.destroy()));
      const client = yield* HttpClient.HttpClient.pipe(
        Effect.provide(
          NodeHttpClient.layerUndiciNoDispatcher.pipe(
            Layer.provide(Layer.succeed(NodeHttpClient.Dispatcher, dispatcher)),
          ),
        ),
      );
      const minters = yield* makeMinters({
        spawner,
        inUse: () => Effect.void,
        refused: () => false,
        userAgent: "ArroxyTest/1.0",
      });
      const { proof } = yield* minters.proof({
        site: "fixture",
        route: site.proxy,
        home: `http://${fixture.HOST}/botguard/`,
        client,
        tools: { bgutils, js },
        binding: "visitor-1",
      });
      // The fixture's proof spells out what made it: the integrity token
      // its GenerateIT gave the user agent the request went out as, then
      // the user agent jsdom reported.
      expect(Option.map(proof, (p) => Buffer.from(p, "base64url").toString())).toEqual(
        Option.some("ua=ArroxyTest/1.0|navigator=ArroxyTest/1.0|visitor-1"),
      );
      expect(site.requests).toEqual(
        expect.arrayContaining([
          "GET /botguard/",
          "GET /botguard/interpreter.js",
          "POST /api/jnn/v1/GenerateIT",
        ]),
      );
      expect(site.denied).toEqual([]);
    }),
);

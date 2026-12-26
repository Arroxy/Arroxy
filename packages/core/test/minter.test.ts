// Sites' minters on a spawner that starts nothing.

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import { HttpClient } from "effect/http";
import { Spawner, type ToolRef } from "@arroxy/engine/values";
import { makeMinters } from "../src/minter.ts";

it.effect("a minter that fails says so in the log without the proxy's address or password", () => {
  const logs: Array<string> = [];
  const tool = (name: "bgutils" | "js-runtime"): ToolRef => ({
    tool: name,
    version: "1",
    dir: "/nowhere",
    files: {},
  });
  return Effect.gen(function* () {
    const minters = yield* makeMinters({
      spawner: Layer.succeed(Spawner, {
        spawn: () => Effect.fail({ reason: "no such file" }),
      } as never),
      inUse: () => Effect.void,
      refused: () => false,
      userAgent: "ArroxyTest/1.0",
    });
    yield* minters.proof({
      site: "youtube",
      route: "http://ann:s3cret@proxy.test:8080",
      home: "https://site.test/",
      client: HttpClient.make(() => Effect.never),
      tools: { bgutils: tool("bgutils"), js: tool("js-runtime") },
      binding: "visitor-1",
    });
    expect(logs.join("\n")).toContain("youtube");
    expect(logs.join("\n")).not.toMatch(/s3cret|proxy\.test/);
  }).pipe(
    Effect.provide(
      Logger.layer([Logger.make((o) => void logs.push([o.message].flat().map(String).join(" ")))]),
    ),
  );
});

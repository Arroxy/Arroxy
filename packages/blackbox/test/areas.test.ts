// The areas a daemon turns off (ARCHITECTURE.md, Contract and handshake,
// "A release serves the areas it turns on"), as its start decides them:
// a user's core turns off what a release does, where dev and test cores
// turn every area on.  What an area off refuses and leaves out is tested
// in process (packages/core/test/tasks.test.ts).

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { connect, stop } from "@arroxy/client/node/connect";
import { offInRelease } from "@arroxy/contract/areas";
import { startDaemon, tempFolder } from "./daemon.ts";

const run = <A, E>(e: Effect.Effect<A, E, never>) => Effect.runPromise(e);

it("a daemon started as a user's core turns the release's areas off and refuses a ref of one as not built", async () => {
  const data = tempFolder("data");
  const daemon = startDaemon(data, [], { allAreas: false });
  await daemon.next("ready");
  const call = (method: string, payload: unknown) =>
    run(
      Effect.scoped(Effect.flatMap(connect(data, "cli"), (s) => s.call(method, payload))),
    ) as Promise<Record<string, any>>;
  const schema = await call("get", { ref: { _tag: "schema" } });
  expect([...schema["off"]].sort()).toEqual([...offInRelease].sort());
  const page = await run(
    Effect.flip(
      Effect.scoped(
        Effect.flatMap(connect(data, "cli"), (s) =>
          s.call("get", { ref: { _tag: "site_page", address: "https://www.youtube.com/" } }),
        ),
      ),
    ),
  );
  expect(page).toMatchObject({
    refusal: { _tag: "not_built", problems: [expect.objectContaining({ path: ["ref"] })] },
  });
  await run(stop(data, "cli"));
  expect(await daemon.exited).toBe(0);
});

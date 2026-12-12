// An add made paused.  Hand-written, modeled on Add without starting, and on
// blackbox/test/wants.test.ts: its tasks wait on the add's pause, and offer
// Resume add.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import type { Scenario } from "../build.ts";

export const pausedAdd: Scenario = {
  about: "an add of three links made paused, its tasks waiting on Resume add",
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: ["file", "song", "post"].map((id) => ({ _tag: "link", url: fixture.link(id) })),
        want: "paused",
      });
      const refs = (added["tasks"] as ReadonlyArray<{ readonly ref: object }>).map((t) => t.ref);
      for (const ref of refs) {
        const wait = (yield* ctx.call("get", { ref }))["state"]?.["wait"];
        if (wait?.["_tag"] !== "paused" || wait["by"] !== "add")
          return yield* Effect.fail(
            new Error(`expected a task paused by its add, got ${JSON.stringify(wait)}`),
          );
      }
      return { refs };
    }),
};

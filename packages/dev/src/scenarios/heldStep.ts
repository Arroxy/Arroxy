// A download held by its site's rate limit.  Hand-written, modeled on a
// site that answers 429 Too Many Requests for an hour, and on
// blackbox/test/pacing.test.ts.  `pnpm dev site rate-limit off`, then Try
// now, lets it through.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { holdOf, type Scenario, until } from "../build.ts";

export const heldStep: Scenario = {
  about: "a download held in a cooldown after its site said slow down, which Try now lets through",
  build: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.pull("rate-limit", "on", "3600");
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.link("file") }],
      });
      const task = added["tasks"][0]["ref"];
      yield* until(ctx, task, (r) => holdOf(r)?.["code"] === "cooldown");
      return {
        refs: [task],
        next: [{ site: ["rate-limit", "off"] }, { cli: ["task", "try-now", String(task["id"])] }],
      };
    }),
};

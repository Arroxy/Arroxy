// A queue with downloads in several states at once, as a selection meets
// them: the full queue (one running, three waiting for its slot) and two
// more downloads, each paused by itself, as Pause on its row does.
// Hand-written, from the full queue and blackbox/test/wants.test.ts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Obj, type Scenario, until } from "../build.ts";
import { fullQueue } from "./fullQueue.ts";

export const busyQueue: Scenario = {
  about: "one download running, three waiting for a free download slot, and two paused",
  build: (ctx) =>
    Effect.gen(function* () {
      const full = yield* fullQueue.build(ctx);
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: ["p001", "p002"].map((id) => ({ _tag: "link", url: fixture.link(id) })),
      });
      const paused = (added["tasks"] as ReadonlyArray<{ readonly ref: Obj }>).map((t) => t.ref);
      // Looked up first, as the slot the running one holds keeps them from
      // fetching: a pause that came before its look-up would leave it unknown
      // on some runs and not on others.
      const probed = (r: Obj) =>
        (r["steps"] as ReadonlyArray<Obj>).some(
          (s) => s["kind"] === "probe" && s["state"] === "done",
        );
      for (const ref of paused) yield* until(ctx, ref, probed);
      yield* ctx.call("edit", { batch: paused.map((ref) => ({ ref, patch: { want: "paused" } })) });
      for (const ref of paused) {
        const wait = (yield* ctx.call("get", { ref }))["state"]?.["wait"];
        if (wait?.["_tag"] !== "paused" || wait["by"] !== "task")
          return yield* Effect.fail(
            new Error(`expected a task paused by itself, got ${JSON.stringify(wait)}`),
          );
      }
      return { ...full, refs: [...full.refs, ...paused] };
    }),
};

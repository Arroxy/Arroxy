// A playlist added to keep its first few, whose site doesn't say how many
// it holds: its walk stopped there with its kept_first notice and Download the
// rest, and its downloads, done, stand in its place in Done.  A few: each
// download costs this scenario's build most of a second on a Windows runner.
// Hand-written, modeled on a person's paste of a playlist under a profile
// that keeps the first few (ARCHITECTURE.md, Contract and handshake, "A write
// that takes a list past what the person saw needs their yes"), and on
// uncountedQuestion.ts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import type { Scenario } from "../build.ts";

/** How many of the playlist's entries the scenario keeps, and so downloads. */
export const KEPT = 2;

export const keptFirst: Scenario = {
  about: `a playlist of 300 its site doesn't count, added to keep its first ${KEPT}: its walk stopped there, with Download the rest, and its ${KEPT} downloads done`,
  shows: { screen: "Done" },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("uncounted") }],
        choices: { howMany: KEPT },
      });
      const task = added["tasks"][0]["ref"];
      // Its downloads done too, as `wait` waits for a list's downloads.
      yield* ctx.call("wait", { ref: task });
      const record = yield* ctx.call("get", { ref: task });
      if (!(record["notices"] ?? []).some((n: { code?: string }) => n.code === "kept_first"))
        return yield* Effect.fail(
          new Error(`expected kept_first, got ${JSON.stringify(record["notices"])}`),
        );
      return { refs: [task] };
    }),
};

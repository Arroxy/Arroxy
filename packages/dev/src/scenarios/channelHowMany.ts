// A channel's add waiting on how many of its entries to keep, under a tab
// filter that keeps two tabs, so its entries are lists; beside it, a
// playlist's add, whose entries are videos, waiting on the same.  Hand-written,
// modeled on a person's paste of a channel link under a profile that asks
// how many, where 10 over a channel's tabs means 10 videos from each tab,
// and on listQuestion.ts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const channelHowMany: Scenario = {
  about:
    "an add of a channel keeping its Videos and Shorts tabs, waiting on how many of each to keep, and a playlist's waiting on how many",
  shows: { details: 2 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("channel") }],
        choices: { howMany: "ask", "filter.tab": ["videos", "shorts"] },
      });
      const plain = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("playlist") }],
        choices: { howMany: "ask" },
      });
      const refs = [added["tasks"][0]["ref"], plain["tasks"][0]["ref"]];
      for (const ref of refs) {
        yield* ctx.call("wait", { ref });
        yield* waitsOn(yield* ctx.call("get", { ref }), "question");
      }
      return { refs };
    }),
};

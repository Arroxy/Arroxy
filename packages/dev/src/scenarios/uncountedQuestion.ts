// A long list's add waiting on which of its entries to keep, whose site
// doesn't say how many the list holds, so its answer starts an unknown
// number of downloads.  Hand-written, modeled on a person's paste of a
// playlist with "Ask me" (ARCHITECTURE.md, Contract and handshake, the size
// rule), and on bigList.ts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const uncountedQuestion: Scenario = {
  about:
    "an interactive add of a playlist of 300 its site doesn't count, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("uncounted") }],
        choices: { "*": "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

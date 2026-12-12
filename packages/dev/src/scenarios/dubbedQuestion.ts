// An add of the fixture's many-dubbed video waiting on its question, as
// `item-question` is of the plain one: seven sound languages with Stable
// volume twins and 13 subtitle tracks to pick from.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const dubbedQuestion: Scenario = {
  about:
    "an interactive add of a video with seven sound languages and 13 subtitle tracks, waiting on its question",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("dubbed-many") }],
        choices: { "*": "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

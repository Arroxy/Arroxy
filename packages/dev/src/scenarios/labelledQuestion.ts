// An add of the labelled fixture video waiting on its question, as
// `item-question` is of the plain one: the format grid with every label a
// site marks.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const labelledQuestion: Scenario = {
  about:
    "an interactive add of a 360° video whose formats and sound tracks carry every label, waiting on its question",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("labelled") }],
        choices: { "*": "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

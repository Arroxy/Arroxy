// An add waiting on its question.  Hand-written, modeled on a person's
// paste of one video link with "Ask me" (the interactive add of
// ARCHITECTURE.md, Questions) and on blackbox/test/questions.test.ts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const itemQuestion: Scenario = {
  about: "an interactive add of one video, waiting on its question",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("video") }],
        choices: { "*": "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

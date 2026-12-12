// An add of the Dolby fixture video waiting on its question, as
// `item-question` is of the plain one: sound in Dolby Digital and Dolby
// Digital Plus 5.1 beside stereo Opus and AAC.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const dolbyQuestion: Scenario = {
  about:
    "an interactive add of a video with Dolby Digital and Dolby Digital Plus 5.1 sound beside stereo, waiting on its question",
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("dolby-sound") }],
        choices: { "*": "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

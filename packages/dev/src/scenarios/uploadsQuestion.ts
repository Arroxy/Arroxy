// A channel's uploads waiting on which of them to keep: 150 videos listed
// newest first, each with its date, so a person can order them by date.
// Hand-written, modeled on a person's paste of a channel's uploads with
// "Ask me", and on bigList.ts.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const uploadsQuestion: Scenario = {
  about: "an interactive add of a channel's 150 dated uploads, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("uploads") }],
        choices: { "*": "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

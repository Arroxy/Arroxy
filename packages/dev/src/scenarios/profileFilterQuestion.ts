// A list's add waiting on which of its entries to keep, under a profile of
// the user's whose title filter leaves one of them out, so another profile
// given to that entry may keep it.  Hand-written, modeled on
// listQuestion.ts, with the filter in a profile rather than the add.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const profileFilterQuestion: Scenario = {
  about:
    "an interactive add of a playlist of five under a profile whose title filter leaves one out, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const made = yield* ctx.call("edit", {
        batch: [
          {
            ref: { _tag: "profile" },
            patch: { name: "Not p004", choices: { "filter.title": { excludes: ["p004"] } } },
          },
        ],
      });
      const profile = made["results"][0]["created"]["key"];
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.listLink("playlist") }],
        choices: { "*": "ask" },
        profile,
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

// A list's add waiting on which of its entries to keep, one of which its
// title filter would leave out.  Hand-written, modeled on a person's paste
// of a playlist link with "Ask me" (the interactive add of ARCHITECTURE.md,
// Questions), under a profile that skips titles with a word in them, and on
// blackbox/test/lists.test.ts's entries question.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const listQuestion: Scenario = {
  about:
    "an interactive add of a playlist of five, one left out by its title filter, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("playlist") }],
        // Never the first title: a keyboard test ticks the first entry.
        choices: { "*": "ask", "filter.title": { excludes: ["p004"] } },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

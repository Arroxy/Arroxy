// An interactive add of a playlist under a video profile whose entries have
// no video, waiting on which entries to keep: the question asks once which
// profile they read.  Hand-written, modeled on a person's paste of a list of
// files (the fixture's `big-list`) with "Ask me" under a video profile.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const noVideoList: Scenario = {
  about:
    "an interactive add of a playlist of files under a video profile, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 10 } }],
      });
      const added = yield* ctx.call("add", {
        profile: "builtin.1080p",
        inputs: [{ _tag: "link", url: fixture.listLink("big-list") }],
        choices: { entries: "ask" },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

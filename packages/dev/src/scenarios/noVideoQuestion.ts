// An add under a video profile of a link that has no video, waiting on the
// question of what to make of it instead.  Hand-written, modeled on
// core/test/tasks.test.ts: a song has sound and no picture.  The profile is one
// a person picked: the one a new device starts with counts as nobody's pick, and
// the line for sound by itself would give the song another.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const noVideoQuestion: Scenario = {
  about: "an add of a link with no video under a video profile, waiting on its question",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        inputs: [{ _tag: "link", url: fixture.link("song") }],
        profile: "builtin.720p",
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
      return { refs: [task] };
    }),
};

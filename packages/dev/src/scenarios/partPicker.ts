// Four interactive adds waiting on their questions, where the part to
// download is asked: a talk of 42:17 with no chapters; a video whose site
// gives no length; a clip, whose link names 1:30 to 1:45 of a 12:00 stream;
// and a course of 3:22:50 in 19 chapters, pasted with a
// start in its link (`t=232`, 3:52, as a video site's share link carries
// one), the one the window opens on.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, waitsOn } from "../build.ts";

export const partPicker: Scenario = {
  about:
    "four videos waiting on their questions, to pick a part of: one with chapters and a start in its link, one with a length alone, one with neither, and a clip of one",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const refs = [];
      for (const url of [
        fixture.link("talk"),
        fixture.link("nolength"),
        fixture.link("clip"),
        `${fixture.link("course")}?t=232`,
      ]) {
        const added = yield* ctx.call("add", {
          inputs: [{ _tag: "link", url }],
          choices: { "*": "ask" },
        });
        const task = added["tasks"][0]["ref"];
        yield* ctx.call("wait", { ref: task });
        yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
        refs.push(task);
      }
      return { refs };
    }),
};

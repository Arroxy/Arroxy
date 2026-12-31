// A playlist of sixty under two filters of its add, a length and a date, whose
// listing shows both: twelve left out, the rest in line behind the downloads
// that run, stalled partway, so its row stays in Downloading.  Hand-written,
// modeled on a person who takes a playlist's newer, longer videos.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Scenario, until } from "../build.ts";

const LEFT_OUT = 12;

export const listLeftOut: Scenario = {
  about: "a playlist of 60 downloading, 12 of its videos left out as too short or too old",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      for (let i = 1; i <= 60; i++) yield* ctx.pull("stall", `d${String(i).padStart(3, "0")}`);
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.listLink("dated-list") }],
        choices: {
          "filter.duration": { min: 120_000 },
          "filter.date": { after: "2026-06-05" },
        },
      });
      const task = added["tasks"][0]["ref"];
      yield* until(
        ctx,
        task,
        (r) => r["leftOut"]?.["count"] === LEFT_OUT && r["downloads"]?.["total"] === 60 - LEFT_OUT,
      );
      return { refs: [task] };
    }),
};

// A long list's add waiting on which of its entries to keep.  Hand-written,
// modeled on a person's paste of a channel's 300 uploads with "Ask me",
// which a screen has to page through rather than show at once.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { type Context, type Scenario, waitsOn } from "../build.ts";

// `list`: a list of files or the clips' (catalog.ts); the files take Everything.
const asking = (ctx: Context, list = "big-list") =>
  Effect.gen(function* () {
    const added = yield* ctx.call("add", {
      ...(list === "big-clip-list" ? {} : { profile: "builtin.everything" }),
      inputs: [{ _tag: "link", url: fixture.listLink(list) }],
      choices: { "*": "ask" },
    });
    const task = added["tasks"][0]["ref"];
    yield* ctx.call("wait", { ref: task });
    yield* waitsOn(yield* ctx.call("get", { ref: task }), "question");
    return { refs: [task] };
  });

export const bigList: Scenario = {
  about: "an interactive add of a 300-entry playlist, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) => asking(ctx),
};

/**
 * The same of 5 entries with the load limit at 2: two are listed, and each
 * listing past them lists 2 more, so few are left to download once answered.
 */
export const listShortPages: Scenario = {
  about:
    "an interactive add of a 5-entry playlist, listed 2 at a time, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.andThen(
      ctx.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 2 } }],
      }),
      asking(ctx, "playlist"),
    ),
};

/** The list of 300 as clips, which video profiles take, listed 10 at a time, for the entries given another video profile. */
export const bigClipListShortPages: Scenario = {
  about:
    "an interactive add of a 300-entry playlist of clips, listed 10 at a time, waiting on which entries to keep",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.andThen(
      ctx.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 10 } }],
      }),
      asking(ctx, "big-clip-list"),
    ),
};

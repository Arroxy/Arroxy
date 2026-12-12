// A download held for a sign-in.  Hand-written, modeled on an age-gated
// video added with no sign-in at its site, and on
// blackbox/test/signins.test.ts.  The fix is a sign-in, which a person makes
// in Explore and a dev makes with the fixture site's `signIn`, never the
// dev cookie store.

import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import { holdOf, type Scenario } from "../build.ts";

export const signInWall: Scenario = {
  about: "a download of a video only a signed-in account sees, held for a sign-in",
  shows: { details: 1 },
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.link("members") }],
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      const record = yield* ctx.call("get", { ref: task });
      if (holdOf(record)?.["code"] !== "sign_in")
        return yield* Effect.fail(
          new Error(`expected a sign-in hold, got ${JSON.stringify(record["state"])}`),
        );
      return { refs: [task], next: [{ site: ["sign-in", "alice"] }] };
    }),
};

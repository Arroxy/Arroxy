// A core that asks a person for feedback, and one that asks for a star on
// GitHub: the finished downloads that reach a milestone, made as a person
// makes them, from the fixture site's items.  Both start with the address of
// the fixture site's stand-in intake, as a release's daemon does, since a
// core without one asks nothing.  The star ask comes once the feedback ask at
// the 10th download is answered and 15 more finish.

import { Effect } from "effect";
import { HOST } from "@arroxy/fixture-site/site";
import * as fixture from "@arroxy/fixture-site/site";
import { type Context, type Obj, type Scenario } from "../build.ts";

// `count` downloads of the fixture site's items from `b<from>`, each an add
// of its own.  In order, one at a time, each finished before the next is
// added, they end in the order of their numbers, as Downloads lists them, on
// every run; else all at once, for downloads the window never shows on screen.
const finish = (ctx: Context, from: number, count: number, inOrder: boolean) =>
  Effect.forEach(
    Array.from({ length: count }, (_, i) => `b${String(from + i).padStart(3, "0")}`),
    (id) =>
      Effect.gen(function* () {
        const added = yield* ctx.call("add", {
          profile: "builtin.everything",
          inputs: [{ _tag: "link", url: fixture.link(id) }],
        });
        const ref = added["tasks"][0]["ref"] as Obj;
        yield* ctx.call("wait", { ref });
        return ref;
      }),
    { concurrency: inOrder ? 1 : "unbounded" },
  );

// A scenario's session is a command line's, so the asks, which stand only in a
// person's clients, aren't in its reads: it counts the downloads it finished
// and names the notice it answers, `feedback_ask:<milestone>`.
const done = (ctx: Context, refs: ReadonlyArray<Obj>) =>
  Effect.gen(function* () {
    const states = yield* Effect.forEach(refs, (ref) =>
      Effect.map(ctx.call("get", { ref }), (r) => r["state"]?.["_tag"]),
    );
    if (states.some((st) => st !== "done"))
      return yield* Effect.fail(new Error(`expected every download done, got ${states}`));
  });

export const feedbackAsked: Scenario = {
  about: "a core that has finished 10 downloads, so the queue's record asks for feedback",
  daemon: () => ["--feedback-url", `http://${HOST}/feedback`],
  build: (ctx) =>
    Effect.gen(function* () {
      const refs = yield* finish(ctx, 1, 10, true);
      yield* done(ctx, refs);
      return { refs };
    }),
};

export const starAsked: Scenario = {
  about:
    "a core that has finished 25 downloads and answered the feedback ask with Not now, so the queue's record asks for a star on GitHub",
  daemon: () => ["--feedback-url", `http://${HOST}/feedback`],
  build: (ctx) =>
    Effect.gen(function* () {
      // the window shows the 15 that end last; these 10 end below them,
      // so their order shows nowhere.
      const first = yield* finish(ctx, 1, 10, false);
      yield* ctx.call("edit", {
        batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["feedback_ask:10"] } }],
      });
      const rest = yield* finish(ctx, 11, 15, true);
      yield* done(ctx, [...first, ...rest]);
      return { refs: [...first, ...rest] };
    }),
};

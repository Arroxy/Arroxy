// A core that offers feedback: it starts with the address of the fixture
// site's stand-in intake (`--feedback-url`, which a packaged app's daemon
// gets from its build), so a report goes out on the route, to the site,
// which stores it (`feedback-received`) as the maintainers' intake would.
// Most other scenarios have no address, as a source run has none; those
// that ask for a missing language have this one, where its votes go.

import { Effect } from "effect";
import { HOST, link } from "@arroxy/fixture-site/site";
import type { Obj, Scenario } from "../build.ts";
import { deep } from "./failedDownload.ts";

/** The flag that gives a scenario's daemon the fixture site's stand-in intake. */
export const intake = ["--feedback-url", `http://${HOST}/feedback`];

export const feedbackIntake: Scenario = {
  about: "a core with nothing added that can send feedback, to the fixture site's stand-in intake",
  shows: { feedback: true },
  daemon: () => intake,
  build: () => Effect.succeed({ refs: [] }),
};

/**
 * What a report about a failed download starts from: one that finished, one
 * whose failure is the person's to fix (its folder) and one a missing tool
 * stopped, since a scenario sets up none.  Before them, two made-up links of
 * public sites, which the same lack stops before any request: a report
 * offers no link of the fixture site's, whose address is no public one.
 */
export const feedbackFailed: Scenario = {
  about:
    "a core that can send feedback, with a download that finished, one that failed on a folder path too long and three that failed on a tool it doesn't have",
  daemon: () => intake,
  build: (ctx) =>
    Effect.gen(function* () {
      const refs: Array<Obj> = [];
      for (const [url, choices] of [
        ["https://www.youtube.com/watch?v=madeup-0001", {}],
        ["https://vimeo.com/100000001/abcdef1234", {}],
        [link("q001"), {}],
        [link("q002"), { folder: deep }],
        [link("subtitled"), {}],
      ] as const) {
        const added = yield* ctx.call("add", {
          profile: "builtin.everything",
          inputs: [{ _tag: "link", url }],
          choices,
        });
        const ref = added["tasks"][0]["ref"] as Obj;
        yield* ctx.call("wait", { ref });
        refs.push(ref);
      }
      const causes = yield* Effect.forEach(refs, (ref) =>
        Effect.map(
          ctx.call("get", { ref }),
          (r) => (r["state"]?.["failure"]?.["cause"] ?? r["state"]?.["_tag"]) as string,
        ),
      );
      if (causes.join() !== "tool,tool,done,folder,tool")
        return yield* Effect.fail(
          new Error(`expected tool, tool, done, folder, tool, got ${causes}`),
        );
      return { refs };
    }),
};

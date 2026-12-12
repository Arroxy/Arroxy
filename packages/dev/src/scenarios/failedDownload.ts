// A failed download with the fix it offers.  Hand-written, modeled on a
// folder whose path is too long for the OS, which fails before any fetch
// and offers Choose folder (blackbox/test/journeys.test.ts).

import * as os from "node:os";
import * as path from "node:path";
import { Effect } from "effect";
import * as fixture from "@arroxy/fixture-site/site";
import type { Scenario } from "../build.ts";

/**
 * The folder the download is given: deeper than any OS's whole-path limit, in
 * levels a name can hold; never made, since the core refuses it before making
 * any folder.
 */
export const deep = path.join(os.tmpdir(), ...Array.from({ length: 25 }, () => "d".repeat(200)));

export const failedDownload: Scenario = {
  about: "a download that failed on a folder path too long, offering to choose another folder",
  build: (ctx) =>
    Effect.gen(function* () {
      const added = yield* ctx.call("add", {
        profile: "builtin.everything",
        inputs: [{ _tag: "link", url: fixture.link("file") }],
        choices: { folder: deep },
      });
      const task = added["tasks"][0]["ref"];
      yield* ctx.call("wait", { ref: task });
      const record = yield* ctx.call("get", { ref: task });
      const failure = record["state"]?.["failure"];
      const fixes = (failure?.["actions"] ?? []) as ReadonlyArray<{ readonly code: string }>;
      if (failure?.["code"] !== "path_too_long" || !fixes.some((a) => a.code === "pick_folder"))
        return yield* Effect.fail(
          new Error(
            `expected path_too_long offering pick_folder, got ${JSON.stringify(record["state"])}`,
          ),
        );
      return { refs: [task] };
    }),
};

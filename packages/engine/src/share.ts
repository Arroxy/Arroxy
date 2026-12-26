// How a running tool follows its share of the speed limit (ARCHITECTURE.md,
// Waits, "A download speed limit is a setting the downloads share").  Arroxy's
// builds of yt-dlp and gallery-dl carry an add-on (`share/`), which holds the
// tool to the share a file names and says on stderr what it used.  A tool without it,
// or one it doesn't fit, says nothing and keeps the limit it was started with.

import * as path from "node:path";
import { Effect, type FileSystem, Option, Stream } from "effect";
import type { Run, Spawner, ToolRef } from "./values.ts";

/** What a download fetched since it last said so, and whether its share held any of it back. */
export interface Used {
  readonly bytes: number;
  readonly waited: boolean;
}

/** The folder of the add-on `tool` carries, if it does, with a folder in it for each tool. */
export const shareAddOn = (tool: ToolRef): string | undefined =>
  tool.files["share"] === undefined ? undefined : path.dirname(tool.files["share"]);

const USED = "[arroxy:share] ";
const usedOf = (line: string): Used | undefined => {
  try {
    const { bytes, waited } = JSON.parse(line.slice(USED.length)) as Partial<Used>;
    return typeof bytes === "number" ? { bytes, waited: waited === true } : undefined;
  } catch {
    return undefined;
  }
};

/**
 * `spawner`, whose tools are told `run`'s share as it changes, and whose
 * reports go to `used` rather than their stderr; as it is where nobody asks.
 * The engine still loads the add-on with its tool's own option, and passes its
 * tool the rate it starts at.
 */
export const following = (a: {
  readonly spawner: Spawner["Service"];
  readonly fs: FileSystem.FileSystem;
  readonly run: Run;
  readonly used: ((u: Used) => Effect.Effect<void>) | undefined;
}): Spawner["Service"] => ({
  spawn: (command) =>
    Effect.gen(function* () {
      const heard = a.used;
      if (heard === undefined || shareAddOn(command.tool) === undefined)
        return yield* a.spawner.spawn(command);
      const file = path.join(a.run.scratch, "share");
      // The add-on keeps the last share it read where a write fails.
      const tell = (rate: number | undefined) =>
        Effect.ignore(
          a.fs.writeFileString(
            file,
            `${rate === undefined ? "-" : Math.max(1, Math.floor(rate))} .`,
          ),
        );
      // Not by `get`, which says that its tool starts at what it answers.
      yield* tell(Option.getOrUndefined(yield* Stream.runHead(a.run.rate.changes)));
      yield* Effect.forkScoped(Stream.runForEach(a.run.rate.changes, tell));
      const running = yield* a.spawner.spawn({
        ...command,
        env: { ...command.env, ARROXY_SHARE: file },
      });
      return {
        ...running,
        stderr: Stream.filterEffect(running.stderr, (line) => {
          // A report ends the line before it, which may leave an empty one.
          if (!line.startsWith(USED)) return Effect.succeed(line !== "");
          const used = usedOf(line);
          return Effect.as(used === undefined ? Effect.void : heard(used), false);
        }),
      };
    }),
});

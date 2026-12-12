// What a Quit costs the user, asked before the drain (ARCHITECTURE.md,
// Updates): the queue record's `ifStopped`, all of it for a plain Quit and
// only what the core marks `onUpdate` for one that installs an update.
import type { QueueRecord } from "@arroxy/contract/records";
import type { Read } from "@arroxy/contract/codec";
import { Effect } from "effect";
import { say } from "./say.ts";

/**
 * The messages a Quit shows, empty when there is nothing to ask.  A core
 * too busy to answer within 2 seconds may be cut short too; one that
 * can't be reached has nothing a drain would lose.
 */
export const quitLosses = (
  queue: Effect.Effect<Read<typeof QueueRecord>, unknown>,
  forUpdate: boolean,
): Effect.Effect<ReadonlyArray<string>> =>
  queue.pipe(
    Effect.map((q) => q.ifStopped.filter((l) => !forUpdate || l.onUpdate).map((l) => l.message)),
    Effect.timeoutOrElse({
      duration: "2 seconds",
      orElse: () => Effect.sync(() => [say("quit.mayStop")]),
    }),
    Effect.orElseSucceed(() => []),
  );

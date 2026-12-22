// What a Quit costs the user, asked before the drain (ARCHITECTURE.md,
// Updates): the queue record's `ifStopped`, all of it for a plain Quit and
// only what the core marks `onUpdate` for one that installs an update.
import type { QueueRecord } from "@arroxy/contract/records";
import type { Read } from "@arroxy/contract/codec";
import { text } from "@arroxy/client/text";
import { Effect } from "effect";
import { say, translate } from "./say.ts";

/**
 * The losses a Quit shows, each in the app's language, empty when there is
 * nothing to ask.  A core too busy to answer within 2 seconds may be cut
 * short too; one that can't be reached has nothing a drain would lose.
 * The queue's record comes over `held`, the session the app holds, so the
 * 2 seconds time the core's answer alone: opening a session can take
 * longer, as under Rosetta.  With none held, `fresh` opens one.
 */
export const quitLosses = (
  held: Effect.Effect<Read<typeof QueueRecord>, unknown> | undefined,
  fresh: Effect.Effect<Read<typeof QueueRecord>, unknown>,
  forUpdate: boolean,
): Effect.Effect<ReadonlyArray<string>> =>
  (held ?? fresh).pipe(
    Effect.map((q) =>
      q.ifStopped
        .filter((l) => !forUpdate || l.onUpdate)
        .map((l) => text(translate(), "if_stopped", l)),
    ),
    Effect.timeoutOrElse({
      duration: "2 seconds",
      orElse: () => Effect.sync(() => [say("quit.mayStop")]),
    }),
    Effect.orElseSucceed(() => []),
  );

// What a Quit costs the user, asked before the drain (ARCHITECTURE.md,
// Updates): the queue record's `ifStopped`, all of it for a plain Quit and
// only what the core marks `onUpdate` for one that installs an update.
import type { QueueRecord } from "@arroxy/contract/records";
import type { Read } from "@arroxy/contract/codec";
import { text } from "@arroxy/client/text";
import { ConnectError } from "@arroxy/client/session";
import { Cause, Effect } from "effect";
import { say, translate } from "./say.ts";

// Whether `cause` says no download runs, as no core is there or its boot
// failed, rather than that the app couldn't tell.
const runsNothing = (cause: Cause.Cause<unknown>) => {
  const e = Cause.squash(cause);
  if (!(e instanceof ConnectError)) return false;
  return (
    e.code === "none_running" ||
    e.code === "unreachable" ||
    (e.refused?.code === "not_ready" && e.refused.params?.["state"] === "failed")
  );
};

/**
 * The losses a Quit shows, each in the app's language, empty when there is
 * nothing to ask.  A core too busy to answer within 2 seconds, or whose
 * record can't be read, may be cut short too; one that can't be reached, or
 * whose boot failed, has nothing a drain would lose.  The queue's record comes over `held`, the
 * session the app holds, so the 2 seconds time the core's answer alone:
 * opening a session can take longer, as under Rosetta.  With none held, or
 * one that fails, `fresh` opens one.
 */
export const quitLosses = (
  held: Effect.Effect<Read<typeof QueueRecord>, unknown> | undefined,
  fresh: Effect.Effect<Read<typeof QueueRecord>, unknown>,
  forUpdate: boolean,
): Effect.Effect<ReadonlyArray<string>> => {
  const mayStop = () => [say("quit.mayStop")];
  return (held === undefined ? fresh : Effect.catchCause(held, () => fresh)).pipe(
    Effect.map((q) =>
      q.ifStopped
        .filter((l) => !forUpdate || l.onUpdate)
        .map((l) => text(translate(), "if_stopped", l)),
    ),
    Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.sync(mayStop) }),
    Effect.catchCause((cause) => Effect.sync(() => (runsNothing(cause) ? [] : mayStop()))),
  );
};

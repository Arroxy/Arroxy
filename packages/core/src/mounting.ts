// Tells whether the drive under a folder was pulled out and put back while a tool
// wrote there, which no error says (partials.ts, "A drive pulled out").

import { Effect } from "effect";
import { underPortal } from "./documents.ts";
import { type Files, isOffline } from "./files.ts";

/** Tells whether a folder's drive was pulled out and put back while something ran there. */
export interface Mounting {
  // Whether the folder is on another mounting of a drive than it was; not when
  // nothing is there.
  readonly another: Effect.Effect<boolean, unknown>;
  // Run once nothing asks any more.
  readonly end: Effect.Effect<void>;
}
/**
 * Which mounting `folder` is on, to be asked again.  By the device number, which
 * the OS gives no two mounts at once, but the document portal gives one to all
 * that lies under it, whatever drive that is on.  There it is the folder's own
 * number, which the portal makes from the real device and folder; since FAT and
 * exFAT number a folder anew once the system forgot it, the folder is held open;
 * where the system refuses that, the device number is all there is.
 */
export const mountingOf = (
  files: Pick<Files, "stat" | "hold">,
  folder: string,
): Effect.Effect<Mounting, unknown> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const held = underPortal(folder)
        ? yield* Effect.catchIf(
            restore(files.hold(folder)),
            (e) => !isOffline(e),
            () => Effect.succeed(undefined),
          )
        : undefined;
      const sign = Effect.map(files.stat(folder), (st) => (held === undefined ? st?.dev : st?.id));
      const end = held ?? Effect.void;
      const began = yield* Effect.onError(restore(sign), () => end);
      return {
        another: Effect.map(sign, (is) => is !== undefined && began !== undefined && is !== began),
        end,
      };
    }),
  );

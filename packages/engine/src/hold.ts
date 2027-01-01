// Half a file that its length says nothing of.
//
// A tool that fetches one file over several connections gives it its full
// length first and writes in many places, so only the tool's own notes say
// which bytes are there.  They can say more than the drive has: after a power
// cut, once the drive was pulled out, or when the tool emptied the file and
// began it again.  So the core holds such a file (core/src/holds.ts), and a
// tool goes on only from what the core hands it, never from notes it left
// itself.

import { Data, type Effect } from "effect";

/** The bytes from the first to just before the second. */
export type Stretch = readonly [from: number, to: number];

/** What a tool has of a file. */
export interface Has {
  // Which version of which file it is, in the adapter's own words: the same
  // text for as long as the tool goes on with that file, another once it
  // begins one anew for a version of its own.
  readonly of: string;
  readonly size: number; // of the whole file
  // Written, in order, none touching the next.
  readonly stretches: ReadonlyArray<Stretch>;
}

/** Where a tool writes a held file, and what is safely in it. */
export interface Held {
  readonly path: string;
  // Absent: nothing is at `path`, and the tool makes the file.
  readonly has?: Has;
}
/** How often a tool got nothing, and where: the adapter's own word for it. */
export interface InVain {
  readonly at: string;
  readonly times: number;
}
/** What is kept of a file, as the next run would be given it. */
export interface KeptHeld extends Required<Held> {
  // The runs in a row that ended in vain at one place since more was last kept.
  readonly inVain?: InVain;
}

/** A file its tool finished. */
export interface Finished {
  readonly as: string; // the name it gets in its folder
  readonly of: string; // as `Has.of`
  readonly size: number;
}

/**
 * The core can't vouch for a held file.  `drive`: its drive failed, left or
 * lost some of it, so the next run goes on from what was safe before.
 * `cannot`: its drive gives no way to tell what it has, as some shares do, so
 * the file is fetched another way.  `cause`: what the file service failed with,
 * `Offline` among it.
 */
export class HoldFailed extends Data.TaggedError("HoldFailed")<{
  readonly why: "drive" | "cannot";
  readonly cause?: unknown;
}> {}

/**
 * Runs a tool that fetches one file, and gives the file its name once it is
 * whole and on its drive.  Runs nothing where the last run finished the file and
 * only its name was still to be given.
 *
 * `name` tells the file apart in its folder.  `look` reads what the tool has
 * now, and answers undefined when that can't be told, as before its first byte
 * or in the middle of a change; it is asked while the tool runs and once more
 * when it has ended.  `run` has ended the tool when it ends, and succeeds only
 * with a file the tool itself calls complete.
 *
 * Of the tool: it leaves alone what lies past the file's own size, where the
 * core writes a mark; and before it begins the file anew it forgets what it had,
 * then empties the file, so that the mark goes.
 *
 * `keeps`: whether a run that failed so may have its last bytes counted: a
 * site's refusal or a lost connection, never a failure to write.  A run that is
 * stopped always may.  `inVain`: whether a run that failed so and kept no more
 * says that its tool can't go on `at` this place, which `KeptHeld.inVain` counts.
 */
export type Hold = <E, R>(
  o: {
    readonly name: string;
    // Begin from nothing, whatever is kept.
    readonly fresh?: true;
    readonly look: Effect.Effect<Has | undefined>;
    readonly keeps: (e: E) => boolean;
    readonly inVain?: { readonly at: string; readonly is: (e: E) => boolean };
  },
  run: (held: Held) => Effect.Effect<Finished, E, R>,
) => Effect.Effect<string, E | HoldFailed, R>;

/** The held files of one work folder, each by the name `Hold` takes. */
export interface Holds {
  readonly hold: Hold;
  /** What the next run would be given of it; undefined where that is nothing. */
  readonly kept: (name: string) => Effect.Effect<KeptHeld | undefined, HoldFailed>;
  /** Forgets it, as where another tool is to fetch it. */
  readonly drop: (name: string) => Effect.Effect<void, HoldFailed>;
}

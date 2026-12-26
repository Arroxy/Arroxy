// Whether the disk with the core's database is full, which nothing else in the
// core can show: a write it refuses is lost with its reason (ARCHITECTURE.md,
// Failures, "A failure always means a person must act").
//
// Rules callers rely on:
// - It is full from the first write refused for want of room until there is
//   clearly more room than there was since the last refusal, or nothing was
//   refused for two hours.  Never until a write lands: a small one lands on a
//   disk with no room for a large one, and the notice would come and go.
// - It only looks at the free room, and never writes to find out, so it wakes
//   no sleeping disk and takes none of the little room left.

import * as path from "node:path";
import { Effect, Latch, Option } from "effect";
import type { Micros } from "./time.ts";

// How much more room than the least since the last refusal ends it: more than
// the core writes at once, but for the largest adds.
const MORE = 10_000_000;
// How often the room is looked at, and how often once it has been full for
// `SLOWER`, in µs.
const EVERY = "5 seconds";
const LATER = "30 seconds";
// How soon after a look a refusal has it look again.  Within it, the room that
// look saw is the one the write met: by the next look a person may have made
// more, and the notice would then wait for more still.
const SOON = "1 second";
const SLOWER = 5 * 60 * 1_000_000;
// How long without a refusal ends it too, in µs, where the free room can't
// tell, as under a quota.  Longer than the longest wait of a download that
// tries its write again, an hour (tasks.ts).
const QUIET = 2 * 3600 * 1_000_000;

export interface FullDisk {
  /** When its first write was refused, µs. */
  readonly at: Micros;
  readonly folder: string;
  /** Whether a download waits for room on the same disk. */
  readonly downloads: boolean;
}

export const makeFullDisk = (deps: {
  /** The folder with the database. */
  readonly folder: string;
  readonly now: Effect.Effect<Micros>;
  /** The bytes free in a folder; another answer or a failure where nothing says. */
  readonly room: (folder: string) => Effect.Effect<number | "untold" | undefined, unknown>;
  /** The OS's number of the disk a path is on; undefined for nothing there. */
  readonly diskOf: (p: string) => Effect.Effect<number | undefined, unknown>;
  /** The folders downloads wait for room in. */
  readonly waiting: () => ReadonlyArray<string>;
  /** Runs each time `now` answers another; it must not touch the database. */
  readonly changed: Effect.Effect<void>;
  /** Runs once it is full no longer. */
  readonly over: Effect.Effect<void>;
}) => {
  const full = Latch.makeUnsafe(false);
  // Refused since the last look began.
  const again = Latch.makeUnsafe(false);
  let state: (FullDisk & { readonly last: Micros }) | undefined;
  // The least room seen since the last refusal, once looked at.
  let free: number | undefined;
  // The room the last look saw, for `SOON` after it.
  let fresh: number | undefined;
  const room = Effect.map(Effect.option(deps.room(deps.folder)), (r) =>
    Option.isSome(r) && typeof r.value === "number" ? r.value : undefined,
  );
  // A folder not made yet is on the disk of the nearest one that is there.
  const diskOf = (p: string): Effect.Effect<number | undefined> =>
    Effect.flatMap(Effect.option(deps.diskOf(p)), (d) =>
      Option.isSome(d) && d.value === undefined && path.dirname(p) !== p
        ? diskOf(path.dirname(p))
        : Effect.succeed(Option.getOrUndefined(d)),
    );
  const downloadsToo = Effect.gen(function* () {
    const folders = [...new Set(deps.waiting())];
    if (folders.length === 0) return false;
    const own = yield* diskOf(deps.folder);
    const theirs = yield* Effect.forEach(folders, diskOf);
    return own !== undefined && theirs.includes(own);
  });
  const look = Effect.gen(function* () {
    again.closeUnsafe();
    const there = yield* room;
    if (state === undefined) return;
    fresh = there;
    if (there !== undefined) free = Math.min(free ?? there, there);
    const more = there !== undefined && free !== undefined && there >= free + MORE;
    if (more || (yield* deps.now) - state.last >= QUIET) {
      state = undefined;
      fresh = undefined;
      full.closeUnsafe();
      yield* deps.changed;
      return yield* deps.over;
    }
    const downloads = yield* downloadsToo;
    if (state === undefined || downloads === state.downloads) return;
    state = { ...state, downloads };
    yield* deps.changed;
  });
  return {
    /** The disk while it is full; read from memory. */
    now: (): FullDisk | undefined => state,
    /** A write was refused for want of room. */
    refused: Effect.gen(function* () {
      const at = yield* deps.now;
      const first = state === undefined;
      state = { at, folder: deps.folder, downloads: false, ...state, last: at };
      free = fresh;
      again.openUnsafe();
      if (!first) return;
      full.openUnsafe();
      yield* deps.changed;
    }),
    /** Looks at the room for as long as the disk is full; runs beside the core. */
    watch: Effect.forever(
      Effect.gen(function* () {
        yield* full.await;
        yield* look;
        const since = state?.at;
        if (since === undefined) return;
        yield* Effect.sleep(SOON);
        fresh = undefined;
        yield* Effect.timeoutOption(
          again.await,
          (yield* deps.now) - since >= SLOWER ? LATER : EVERY,
        );
      }),
    ),
  };
};

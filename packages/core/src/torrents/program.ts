// The one program that runs all torrents (engine, `swarm.ts`): started with the
// first call that needs it, and ended a while after the last, so nobody who has
// no torrent going has it running.

import { Cause, Clock, Deferred, Effect, Exit, Scope, Semaphore } from "effect";
import type { FileSystem } from "effect";
import {
  type Swarm,
  SwarmFailed,
  type SwarmProgram,
  type SwarmSettings,
  type Way,
} from "@arroxy/engine/swarm";
import type { Live, Spawner, ToolRef } from "@arroxy/engine/values";

/** How long it stays with nothing to do: pausing one and starting another keeps it. */
const IDLE = "20 seconds";
/** How long the program's end may take to be heard of after a call failed by it. */
const HEARD = "5 seconds";
/** One that ran this long wasn't at fault for ending, in ms. */
const WELL = 10 * 60_000;
/**
 * The waits after it ended by itself or couldn't be started, one after another, in
 * ms; past the last it isn't started again unasked.
 */
const AGAIN = [5000, 30_000, 120_000, 600_000];
/** An end this long after the last one begins the count anew, in ms. */
const LONG_AGO = 30 * 60_000;

export interface OneProgram {
  /** Runs `call` on the program, started first where it doesn't run. */
  readonly use: <A, E>(
    call: (s: Swarm) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | SwarmFailed>;
  /** Runs `call` on it if it runs; undefined else. */
  readonly ifRunning: <A, E>(
    call: (s: Swarm) => Effect.Effect<A, E>,
  ) => Effect.Effect<A | undefined, E>;
  /** Ends it now, its calls with it.  The next one is opened by the way there is then. */
  readonly close: Effect.Effect<void>;
  /**
   * How long until it may be used again, in ms, 0 while it runs; none once it ended
   * too often in a row.  For whoever uses it to keep to.
   */
  readonly rest: Effect.Effect<number | undefined>;
  /** A person asks for it: what came before is forgotten. */
  readonly forgive: Effect.Effect<void>;
}

interface Open {
  readonly swarm: Swarm;
  readonly scope: Scope.Closeable;
  readonly since: number;
  readonly over: Deferred.Deferred<never, SwarmFailed>;
  users: number;
  ended: boolean; // by itself
}

/** It lives as long as the scope, which ends its calls as an interruption does. */
export const makeProgram = (deps: {
  readonly program: SwarmProgram;
  /** Waits for it while it is set up.  The scope is the program's own, so it keeps what it runs. */
  readonly tool: Effect.Effect<ToolRef, SwarmFailed, Scope.Scope>;
  readonly folder: string;
  /** The way out now, or why there is none, and then nothing is started.  In the program's scope too. */
  readonly way: Effect.Effect<Way, SwarmFailed, Scope.Scope>;
  readonly settings: Live<SwarmSettings>;
  readonly app: { readonly name: string; readonly version: string };
}): Effect.Effect<OneProgram, never, Scope.Scope | Spawner | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const mine = yield* Effect.scope;
    const context = yield* Effect.context<Spawner | FileSystem.FileSystem>();
    const turn = Semaphore.makeUnsafe(1);
    let open: Open | undefined;
    // When it ended by itself or couldn't be started, in a row.
    const ends: Array<number> = [];

    const count = (at: number) => {
      if (at - (ends.at(-1) ?? at) > LONG_AGO) ends.length = 0;
      ends.push(at);
    };
    const rest = Effect.map(Clock.currentTimeMillis, (at) => {
      if (ends.length === 0 || (open !== undefined && !open.ended)) return 0;
      const wait = AGAIN[ends.length - 1];
      return wait === undefined ? undefined : Math.max(0, ends.at(-1)! + wait - at);
    });

    const closeIt = (o: Open) =>
      Effect.suspend(() => {
        if (open === o) open = undefined;
        return Scope.close(o.scope, Exit.void);
      });
    // Here and not as it starts: a scope ends first what came to it last, and the
    // calls of whoever uses this are to end before the program does.
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => (open === undefined ? Effect.void : closeIt(open))),
    );
    const start = Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const made = yield* Effect.exit(
          restore(
            Effect.gen(function* () {
              const way = yield* deps.way;
              const tool = yield* deps.tool;
              return yield* deps.program.open({
                tool,
                folder: deps.folder,
                way,
                settings: deps.settings,
                app: deps.app,
              });
            }).pipe(Scope.provide(scope), Effect.provide(context)),
          ),
        );
        if (Exit.isFailure(made)) {
          yield* Scope.close(scope, Exit.void);
          // Neither the way nor a program that isn't there is its fault, and each says
          // itself when to look again.
          const why = Cause.squash(made.cause);
          if (
            !Cause.hasInterrupts(made.cause) &&
            !(why instanceof SwarmFailed && (why.why === "way" || why.why === "tool"))
          )
            count(yield* Clock.currentTimeMillis);
          return yield* Effect.failCause(made.cause);
        }
        const over = yield* Deferred.make<never, SwarmFailed>();
        const o: Open = {
          swarm: made.value,
          scope,
          since: yield* Clock.currentTimeMillis,
          over,
          users: 0,
          ended: false,
        };
        open = o;
        yield* made.value.ended.pipe(
          Effect.catch((e) =>
            Effect.gen(function* () {
              const at = yield* Clock.currentTimeMillis;
              if (at - o.since > WELL) ends.length = 0;
              count(at);
              o.ended = true;
              yield* Deferred.fail(over, e);
              // Not from within its own scope, which would wait for this.
              yield* Effect.forkIn(turn.withPermits(1)(closeIt(o)), mine);
            }),
          ),
          Effect.forkIn(scope),
        );
        return o;
      }),
    );
    const ready = turn.withPermits(1)(
      Effect.gen(function* () {
        if (open?.ended === true) yield* closeIt(open);
        if (open !== undefined) return open;
        // Whoever waited while another start failed doesn't try at once again.
        if ((yield* rest) !== 0)
          return yield* new SwarmFailed({ why: "program", raw: "it is left alone for a while" });
        return yield* start;
      }),
    );
    const leave = (o: Open) =>
      Effect.suspend(() => {
        if (--o.users > 0 || open !== o) return Effect.void;
        return Effect.asVoid(
          Effect.forkIn(
            Effect.andThen(
              Effect.sleep(IDLE),
              turn.withPermits(1)(
                Effect.suspend(() => (o.users > 0 || open !== o ? Effect.void : closeIt(o))),
              ),
            ),
            mine,
          ),
        );
      });
    return {
      use: (call) =>
        // Starting it may take as long as its file takes to be read, and is given up
        // with the call.
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            let o = yield* restore(ready);
            while (o !== open) o = yield* restore(ready);
            o.users++;
            const used = o;
            return yield* restore(
              Effect.raceFirst(
                // A call may hear of its end before this does, and `rest` counts it.
                Effect.tapError(call(used.swarm), (e) =>
                  e instanceof SwarmFailed && e.why === "program"
                    ? Effect.ignore(Effect.timeout(Deferred.await(used.over), HEARD))
                    : Effect.void,
                ),
                Deferred.await(used.over),
              ),
            ).pipe(Effect.ensuring(leave(used)));
          }),
        ),
      ifRunning: (call) =>
        Effect.suspend(() => (open === undefined ? Effect.succeed(undefined) : call(open.swarm))),
      close: turn.withPermits(1)(
        Effect.suspend(() => (open === undefined ? Effect.void : closeIt(open))),
      ),
      rest,
      forgive: Effect.sync(() => void (ends.length = 0)),
    };
  });

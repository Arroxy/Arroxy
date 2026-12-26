// A log that keeps to a size while the core runs.
//
// Lines are told at moments of trouble, a full disk or a drive that gives
// no answer among them, so telling one never waits and never fails: it goes
// to a queue in memory, and one write at a time takes what stands there.  A
// write that fails loses its lines and nothing else, and while one gets no
// answer the queue lets go of its oldest.

import * as path from "node:path";
import { Effect, Exit, Latch, Queue, type Scope } from "effect";
import type { Files } from "./files.ts";

/** Past this size, a log's next lines start a new file. */
export const LOG_BYTES = 1 << 20;
// The most lines that wait for a write, the most one write takes, and the
// most characters of a line: one write's text is always less than a file's.
const WAITING = 1000;
const AT_ONCE = 64;
const LINE = 4096;

export interface SizedLog {
  /** Adds a line, at once and whatever the disk does; its line breaks are kept. */
  readonly add: (line: string) => void;
  /** Waits until each line added so far is written or lost, however long a drive takes. */
  readonly written: Effect.Effect<void>;
  /** The lines of the file before this one and of this one, the oldest first. */
  readonly lines: Effect.Effect<ReadonlyArray<string>>;
}

/**
 * The log `<name>.log` in the data folder, and `<name>.previous.log`, the
 * full one before it.  Anyone may delete either at any time.  `name` may put
 * them in a folder of their own, which it makes; the data folder itself it
 * never makes, since a core whose folder was deleted must not bring it back.
 */
export const makeSizedLog = (
  files: Files,
  dataFolder: string,
  name: string,
): Effect.Effect<SizedLog, never, Scope.Scope> =>
  Effect.gen(function* () {
    const file = path.join(dataFolder, `${name}.log`);
    const previous = path.join(dataFolder, `${name}.previous.log`);
    const waiting = yield* Queue.sliding<string>(WAITING);
    const idle = Latch.makeUnsafe(true);
    // Whether the file may end mid-line, as after a write that failed or a
    // core that was killed: the next lines then start on a line of their own.
    let torn = true;
    const write = (lines: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        if ((yield* files.stat(dataFolder)) === undefined) return;
        yield* files.mkdir(path.dirname(file), 0o700);
        const text = lines.map((l) => `${l}\n`).join("");
        const size = (yield* files.stat(file))?.size ?? 0;
        const full = size > 0 && size + Buffer.byteLength(text) > LOG_BYTES;
        // Where another program holds the full file, its lines are lost
        // rather than added past its size.
        if (full) yield* files.rename(file, previous);
        const start = torn && size > 0 && !full ? "\n" : "";
        torn = true;
        const to = yield* files.writer(file, true);
        // A close waits for its write.  A stop that cuts off a write must not
        // wait for one the drive never answers, so it leaves the close behind.
        const wrote = yield* Effect.exit(
          Effect.onInterrupt(to.write(Buffer.from(start + text)), () =>
            Effect.asVoid(Effect.forkDetach(to.close)),
          ),
        );
        yield* to.close;
        torn = Exit.isFailure(wrote);
      });
    yield* Effect.forkScoped(
      Queue.takeBetween(waiting, 1, AT_ONCE).pipe(
        Effect.flatMap((lines) => Effect.ignoreCause(write(lines))),
        Effect.andThen(
          Effect.sync(() => {
            if (Queue.sizeUnsafe(waiting) === 0) idle.openUnsafe();
          }),
        ),
        Effect.forever,
      ),
    );
    const linesOf = (p: string) =>
      Effect.map(
        Effect.catchCause(files.read(p), () => Effect.succeed(undefined)),
        (b) =>
          b === undefined
            ? []
            : b
                .toString("utf8")
                .split("\n")
                .filter((l) => l !== ""),
      );
    return {
      add: (line) => {
        idle.closeUnsafe();
        Queue.offerUnsafe(waiting, line.length > LINE ? `${line.slice(0, LINE)}…` : line);
      },
      written: idle.await,
      lines: Effect.map(Effect.all([linesOf(previous), linesOf(file)]), (of) => of.flat()),
    };
  });

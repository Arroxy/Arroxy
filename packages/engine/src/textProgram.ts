// How an engine for texts runs its program (program.ts), Arroxy's own script
// around the author's WebAssembly file, in a process of its own.

import { Effect, Fiber, Stream } from "effect";
import type { FromProgram, ToProgram } from "./program.ts";
import { Spawner, type SpawnError, type ToolRef } from "./values.ts";

/** Arroxy's Node, as every script of its own runs on, and the program's unpacked files. */
export interface TextTools {
  readonly runtime: ToolRef; // its file is `node`
  readonly program: Pick<ToolRef, "dir" | "files" | "env">; // its files are `program` and `wasm`
}

/**
 * Why no text came.  `language`: the model doesn't know one asked for.
 * `model`: its files are damaged or missing, so they are to be got again.  `input`: the sound can't be read.
 * `crashed`: the process ended before it was done.  `silent`: it said nothing for
 * `SILENT_MINUTES` and was stopped.  `raw` is for a log, never for a person.
 */
export interface TextEngineError {
  readonly _tag: "text_engine_error";
  readonly why: "language" | "model" | "input" | "crashed" | "silent";
  readonly raw: string;
}
export type TextProgramError = TextEngineError | SpawnError;

// Its longest step, twenty seconds of speech, takes 1 to 7 s here and some
// 40 s on a computer many times slower.
export const SILENT_MINUTES = 5;
const TICK_SECONDS = 10;
const STDERR_KEPT = 20;

export const failed = (why: TextEngineError["why"], raw: string) =>
  Effect.fail<TextEngineError>({ _tag: "text_engine_error", why, raw });

/**
 * Gives the program its job and each thing it says to `told`, until it is
 * done.  Interrupting the call, as any end of it, ends the process.
 */
export const runProgram = <Job, Told>(o: {
  readonly tools: TextTools;
  readonly job: Job;
  readonly told: (t: Told) => Effect.Effect<void>;
}): Effect.Effect<void, TextProgramError, Spawner> =>
  Effect.gen(function* () {
    const { runtime, program } = o.tools;
    const p = yield* Spawner.use((s) =>
      s.spawn({
        tool: runtime,
        file: "node",
        args: [program.files["program"] ?? ""],
        cwd: program.dir,
        env: { ...runtime.env, ...program.env },
      }),
    );
    // Left open after the job: the program ends itself once it closes, as when
    // the core is gone.
    const job: ToProgram<Job> = { wasm: program.files["wasm"] ?? "", job: o.job };
    yield* Effect.forkScoped(
      Stream.run(Stream.concat(Stream.make(JSON.stringify(job)), Stream.never), p.stdin),
    );
    const stderr: Array<string> = [];
    const complaints = yield* Effect.forkScoped(
      Stream.runForEach(p.stderr, (l) =>
        Effect.sync(() => {
          stderr.push(l);
          if (stderr.length > STDERR_KEPT) stderr.shift();
        }),
      ),
    );
    let quiet = 0; // ticks since it last said something
    let end: Exclude<FromProgram<Told>, { readonly told: Told }> | undefined;
    const listen = Stream.runForEach(p.stdout, (line) =>
      Effect.suspend(() => {
        quiet = 0;
        let said: FromProgram<Told>;
        try {
          said = JSON.parse(line) as FromProgram<Told>;
        } catch {
          return failed("crashed", line); // cut off as the process was killed
        }
        if ("told" in said) return o.told(said.told);
        end = said;
        return Effect.void;
      }),
    );
    const ended = Effect.gen(function* () {
      yield* listen;
      const code = yield* p.exit;
      yield* Fiber.join(complaints); // its last words may come after its end
      if (end === undefined)
        return yield* failed("crashed", [`exited with ${code}`, ...stderr].join("\n"));
      if ("failed" in end) return yield* failed(end.failed.why, end.failed.raw);
    });
    // Counted in ticks, so a computer that slept through the wait adds one, not hours.
    const watch = Effect.gen(function* () {
      while (quiet * TICK_SECONDS < SILENT_MINUTES * 60) {
        yield* Effect.sleep(`${TICK_SECONDS} seconds`);
        quiet += 1;
      }
      return yield* failed("silent", stderr.join("\n"));
    });
    yield* Effect.raceFirst(ended, watch);
  }).pipe(Effect.scoped);

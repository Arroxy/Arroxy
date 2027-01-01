// The interface of an engine that writes down speech.  It knows sound,
// languages and times, never why a text is wanted or where it is kept.
//
// Each call runs the engine in a process of its own: interrupting it ends
// the process at once, and a crash or a hang ends it with a
// `TextEngineError` (textProgram.ts).

import type { Effect } from "effect";
import type { Spawner } from "./values.ts";
import type { Line } from "./lines.ts";
import type { TextProgramError } from "./textProgram.ts";

/**
 * What an engine hears: a file of nothing but samples, 16 bits, little-endian,
 * 16,000 a second, one channel (FFmpeg's `-f s16le -ar 16000 -ac 1`).
 */
export type SoundFile = string;
export const SAMPLES_A_SECOND = 16_000;

export interface Heard {
  /** What was said since the last report, in order; none where nobody spoke. */
  readonly lines: ReadonlyArray<Line>;
  /**
   * In ms: all before it is heard and reported.  A call that starts `from`
   * here goes on where this one was stopped, with no line lost or twice.
   */
  readonly until: number;
  readonly length: number; // of the whole sound, in ms
}

export interface Guess {
  readonly language: string; // one of those asked about
  readonly sure: number; // 0 to 1; low also where the language spoken is none of them
}

export interface Hearer {
  /**
   * The names of the model's files that `hear` needs for `language`, or `guess`
   * with none given; undefined where the model doesn't know the language.
   */
  readonly files: (language?: string) => ReadonlyArray<string> | undefined;
  /** Writes down `sound`, spoken in `language` (BCP 47), reporting as it goes. */
  readonly hear: (o: {
    readonly sound: SoundFile;
    readonly language: string;
    readonly from?: number; // ms; its start when absent
    readonly report: (h: Heard) => Effect.Effect<void>;
  }) => Effect.Effect<void, TextProgramError, Spawner>;
  /**
   * Which language of `among` is spoken in `sound`, from the first speech in
   * its first ten minutes; none where there is no speech.
   */
  readonly guess: (o: {
    readonly sound: SoundFile;
    readonly among: ReadonlyArray<string>;
  }) => Effect.Effect<Guess | undefined, TextProgramError, Spawner>;
}

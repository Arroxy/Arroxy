// The interface of an engine that translates a text's lines.  As a `Hearer`'s,
// each call is a process of its own that ends when the call is interrupted.

import type { Effect } from "effect";
import type { TextProgramError } from "./textProgram.ts";
import type { Spawner } from "./values.ts";

export interface Translated {
  /**
   * The next lines, in order: with all reports' put together, one for each
   * line given.  One is empty where its line was, or where the
   * translation has fewer words than the sentence had lines; undefined where
   * the model gave its sentence no translation.
   */
  readonly lines: ReadonlyArray<string | undefined>;
  readonly done: number; // lines so far
  readonly total: number;
}

export interface Translator {
  /** The names of the model's files that a pair needs; undefined where it lacks one of the two. */
  readonly files: (from: string, to: string) => ReadonlyArray<string> | undefined;
  /**
   * Translates `lines`, which may break a sentence anywhere: the engine
   * translates whole sentences and shares each out over its lines again.
   * Languages are BCP 47; a region or script the engine can write, such as
   * `pt-PT`, is honoured in `to`.
   */
  readonly translate: (o: {
    readonly lines: ReadonlyArray<string>;
    readonly from: string;
    readonly to: string;
    readonly report: (t: Translated) => Effect.Effect<void>;
  }) => Effect.Effect<void, TextProgramError, Spawner>;
}

// What the line of texts (texts.ts) and those that make one text (speech.ts,
// translate.ts) say to each other.  The line knows the order, what is stored
// and what clients are told; a maker knows how one text is made, and of the
// others that wait only which its own failure is theirs too.

import { Effect } from "effect";
import type { AiTrouble, TextUnwritten } from "@arroxy/contract/texts";
import type { Pick as AiPick, Seen, Terms } from "../ai.ts";
import type { ItemKey, TextFacts } from "../library.ts";
import type { FileOwner, FileSeen, Left, Offered } from "../owned.ts";
import type { Micros } from "../time.ts";

export type Obj = { readonly [k: string]: unknown };

/** What makes a text: Arroxy on this computer, or an AI of the person's. */
export type Hands = "computer" | AiPick;
/** The same as a person names it (contract, `Translator`): `main` is whichever their main model is. */
export type Named = Hands | "main";
/** Who the person was told makes it (contract, `AiTold`). */
export interface Heard {
  readonly pick: Named;
  readonly costs?: boolean;
}

/**
 * What is asked for (writes.ts, `making`).  `ofThings`: each file stands for its
 * thing, so work on another file of that thing is the work meant.
 */
export type Wanted = { readonly ofThings?: boolean } & (
  | {
      readonly _tag: "speech";
      readonly fromSound: boolean;
      readonly language?: string;
      readonly ok?: unknown;
    }
  | {
      readonly _tag: "translation";
      readonly to: string;
      readonly again: boolean;
      /** Who translates it, in place of who the setting names. */
      readonly by?: Named;
      readonly told?: Heard;
      readonly ok?: unknown;
    }
);
export type Does = Wanted["_tag"];

/** Why work ended without its text, as `TextWork` has it. */
export interface Why {
  readonly code: typeof TextUnwritten.strict.Type;
  readonly failure?: { readonly code: string; readonly params: object };
  readonly ai?: typeof AiTrouble.strict.Type;
  readonly language?: string;
}

/**
 * Whether two picks are one: a longer effort costs more, so it is another, for
 * what is under way and for a person's yes to what it costs.
 */
export const isSamePick = (a: Hands | undefined, b: Hands | undefined): boolean =>
  typeof a === "object" && typeof b === "object"
    ? a.service === b.service && a.model === b.model && (a.effort ?? "low") === (b.effort ?? "low")
    : a === b;

/** One text still to be made, or one that ended without it. */
export interface Work {
  readonly id: number;
  readonly of: FileOwner;
  readonly does: Does;
  /** A translation's, into which; for speech, what the person says is spoken. */
  language: string | undefined;
  /** Speech: from the sound, whatever captions the site has. */
  fromSound: boolean;
  /** A translation: every line anew, though it has that translation. */
  readonly again: boolean;
  /** A translation: the language its text is in, as the person says where nothing else does. */
  spoken: string | undefined;
  /**
   * A translation: who makes it, as `Maker.named` said when it was asked for, for
   * as long as it takes; undefined where that was nobody.
   */
  readonly agreed: Hands | undefined;
  /** What that AI was called when it was last seen, for when it is there no more. */
  called: string | undefined;
  /** What an AI that makes it is asked under, as the person was told when they asked for it. */
  readonly terms: Terms;
  /** Asked for by itself, not as one of many. */
  alone: boolean;
  /** A maker's own, for one interrupted to go on from; never stored. */
  kept?: unknown;
}

/** What the one being made does now. */
export interface Now {
  readonly state: "getting_model" | "writing";
  readonly done?: number; // the share, 0 to 1
  readonly language?: string; // spoken, once it is known
}
export interface Say {
  /** Tells clients, a moved share once a second at most. */
  readonly now: (now: Now) => Effect.Effect<void>;
  /**
   * Runs `use`, which has the person's file open.  Who is about to move that file
   * waits for the end of this alone (texts.ts, `leaving`).
   */
  readonly holding: <A, E, R>(use: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /**
   * Runs `use`, a piece that is paid for.  A text that is to go first waits for its
   * end, and is made before the next piece begins; a Stop waits for nothing.
   */
  readonly piece: <A, E, R>(use: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/** Which of these texts need what another failed for. */
export type Needing = (of: ReadonlyArray<Work>) => Effect.Effect<ReadonlyArray<Work>, unknown>;
export type End =
  /** Its text is kept, or was there already. */
  | { readonly _tag: "made" }
  /** Its file is forgotten, so nobody waits for it. */
  | { readonly _tag: "gone" }
  /** It goes on once a person says which language is spoken. */
  | { readonly _tag: "language"; readonly guess?: string }
  /** `others`: which of the others of its kind need what this one failed for, so they end the same way. */
  | {
      readonly _tag: "ended";
      readonly why: Why;
      readonly others?: Needing;
    };

/** An AI of the person's, as they are told of it before it gets any words. */
export interface Told extends Seen {
  readonly pick: AiPick;
}
/**
 * Whether the person was told of this AI, and that it costs where it is known to.
 * One that turns out to cost after all is sent nothing (`Ai.answer`).
 */
export const isTold = (heard: Heard, ai: Told): boolean =>
  isSamePick(heard.pick as Hands, ai.pick) && (!ai.costs || heard.costs === true);

export interface Maker {
  /** Whether what is asked for has to be made of this file, is there already, or can't be. */
  readonly judge: (
    of: FileOwner,
    facts: TextFacts,
    what: Wanted,
    who: Hands | undefined,
  ) => Effect.Effect<"begin" | "has" | Omit<Left, "count">, unknown>;
  /**
   * Who makes what is asked for now: `by`, else whom the setting names; undefined
   * where that is nobody.  An AI of the person's only they may have asked: an AI
   * agent is told `person_only`.
   */
  readonly named: (by?: Named) => Effect.Effect<Hands | undefined, unknown>;
  /** What the person is told of it where it is an AI of theirs, as far as that is known soon. */
  readonly told: (who: Hands | undefined) => Effect.Effect<Told | undefined, unknown>;
  /**
   * Makes it.  Interrupted, all it runs ends, and a later call goes on from
   * `kept`; `drop` lets go of that.  A failure of its own is a defect: what may go
   * wrong is an `End`.
   */
  readonly make: (work: Work, say: Say) => Effect.Effect<End, unknown>;
  readonly drop: (work: Work) => Effect.Effect<void>;
  /** What can be asked of a file; `work`, its own on that file, if any.  From memory. */
  readonly offers: (seen: FileSeen, work: ReadonlyArray<Obj>) => ReadonlyArray<Offered>;
}

export const ended = (
  code: Why["code"],
  more: Omit<Why, "code"> = {},
): End & { readonly _tag: "ended" } => ({ _tag: "ended", why: { code, ...more } });

// A wait shorter than this isn't told, or each of many videos would flash it.
const TOLD_AFTER = "400 millis";
/** What `wait` answers, `told` first where it takes a while. */
export const slowly = <A, E, R>(wait: Effect.Effect<A, E, R>, told: Effect.Effect<void>) =>
  Effect.raceFirst(
    wait,
    Effect.andThen(Effect.sleep(TOLD_AFTER), Effect.andThen(told, Effect.never)),
  );

/** How long a person's own subtitles, still being read, are waited for. */
export const READING = { every: "2 seconds", times: 30 } as const;

/** Whether a file has a text of what is said in it: a translation alone is none. */
export const hasText = (facts: TextFacts): boolean =>
  facts.texts.some((t) => t.source !== "translated");
export type { ItemKey, Micros, TextFacts };

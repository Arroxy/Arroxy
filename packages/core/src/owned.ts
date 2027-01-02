// How a module that owns a kind of record, or an act on a file, meets the
// front.  The front decodes a call, picks the module by the ref's tag, pages
// what it lists, words what it did as a write's report and sends what
// changed; the module knows none of that, and the front nothing of the module.
// So a new module of this shape needs no line of its own in the front
// (owned-front.ts is the join, parts.ts names the modules).

import { Effect } from "effect";
import type { SqlError as Sql } from "effect/sql";
import type { actions, notices, skips } from "@arroxy/contract/codes";
import { TextState } from "@arroxy/contract/texts";

type SqlError = Sql.SqlError;

type Obj = { readonly [k: string]: unknown };

/** Whose text, chat or playback: a download's result or a file of the person's own, by id. */
export interface FileOwner {
  readonly _tag: "result" | "found_file";
  readonly id: string;
}

/** How a text stands while the work on it goes on, or waits for a person. */
export const textGoing: ReadonlyArray<string> = TextState.strict.literals.filter(
  (s) => s !== "unwritten",
);

/** Who writes: its session, and whether that is an AI agent's or on the core's own computer. */
export interface By {
  readonly session: string;
  /** Its kind of client. */
  readonly client: string;
  readonly agent: boolean;
  readonly here: boolean;
}

/** An action a record offers: its code, and the patch that does it, absent for the removal of its record. */
export interface Offered {
  readonly code: keyof typeof actions;
  readonly params?: Obj;
  readonly patch?: Obj;
  /** The record it writes, where that is another one. */
  readonly ref?: Obj;
  /** Of a removal: what it says beside the ref, such as what becomes of a torrent's files. */
  readonly remove?: Obj;
  /** Only a person's: an AI agent's own write of it is skipped as `person_only`. */
  readonly persons?: true;
  /** Each client asks the person first (contract, outcomes.ts, `Action`). */
  readonly confirm?: true;
  /** What the person fills in first, by the slot's need (outcomes.ts, `Slot`), with where in the patch it goes. */
  readonly slots?: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly need: string }>;
}

/** A file as a module sees it to say what it offers: its record, or an item's `found` entry, and the work on its text. */
export interface FileSeen {
  readonly of: FileOwner;
  readonly record: Obj;
  readonly work: ReadonlyArray<Obj>;
}

/** A record as its module knows it: `fields` are the contract's own, the front adds the rest. */
export interface Owned {
  readonly message: string;
  readonly fields: Obj;
  /** Of `fields`, those an AI agent isn't given, such as who the person is. */
  readonly persons?: ReadonlyArray<string>;
  /** Of `fields`, or of one of them (`needs.until`), those that go on by themselves, such as how far it is: its revision says nothing of them. */
  readonly passing?: ReadonlyArray<string>;
  readonly actions: ReadonlyArray<Offered>;
}

/** Why something was left out: the skip's code, and of a set, how many it is so for. */
export interface Left {
  readonly code: keyof typeof skips;
  readonly params: Obj;
  readonly count?: number;
}

/** What a write came to.  `left`: those of a set it left out, while the rest went on. */
export type Did =
  /** `created`: the ref of what it made or joined. */
  | {
      readonly _tag: "changed";
      readonly fields: ReadonlyArray<string>;
      /** Of a set, how many of it changed. */
      readonly count?: number;
      readonly created?: Obj;
      readonly notices?: ReadonlyArray<{
        readonly code: keyof typeof notices;
        readonly params: Obj;
      }>;
      /** More of the report, such as `playback` or `forgets` (calls.ts, `RefReport`). */
      readonly more?: Obj;
      readonly left?: ReadonlyArray<Left>;
    }
  /** `created`: what an edit that makes one found there already. */
  | { readonly _tag: "unchanged"; readonly created?: Obj; readonly left?: ReadonlyArray<Left> }
  | {
      readonly _tag: "removed";
      readonly notices?: ReadonlyArray<{
        readonly code: keyof typeof notices;
        readonly params: Obj;
      }>;
      readonly more?: Obj;
    }
  /** Nothing was done, and why; `others`: those of a set left out for another reason. */
  | ({ readonly _tag: "skipped"; readonly others?: ReadonlyArray<Left> } & Left);

/**
 * A kind of record one module owns whole.  A record's key is its ref less the
 * tag, as the module spells it, the same for the same ref.  The module
 * publishes `{type, key}` on the hub whenever a record of it changes, and a
 * watch reads it again; one that changes many times a second, such as an answer
 * being written, a few times a second at most, as `progress`.
 *
 * The front has already looked at what holds for every module: an AI agent
 * writes none of an AI's records (`person_only`; what else only a person may
 * ask for, the module itself says so of), a write that names a
 * revision the record has left behind is skipped, and a language a write leaves
 * out is the first language.
 */
export interface OwnedRecords {
  readonly keyOf: (ref: Obj) => string;
  readonly refOf: (key: string) => Obj;
  /** `whole`: asked for alone by `get`, so with what a list leaves out, which moves no revision. */
  readonly record: (key: string, whole: boolean) => Effect.Effect<Owned | undefined, SqlError>;
  /** The keys of a set, in the order a client lists them. */
  readonly keys: (where: Obj) => Effect.Effect<ReadonlyArray<string>, SqlError>;
  /** `key`: absent for one still to be made. */
  readonly write: (
    key: string | undefined,
    patch: Obj,
    by: By,
    dryRun: boolean,
  ) => Effect.Effect<Did, SqlError>;
  /** Absent where nothing of it can be removed. */
  readonly remove?: (
    key: string,
    by: By,
    dryRun: boolean,
    /** What else the removal says (writes.ts, `removePayload`). */
    asked?: Obj,
  ) => Effect.Effect<Did, SqlError>;
  /** A session ended, and with it what stays only while it does; absent where nothing does. */
  readonly sessionClosed?: (session: string) => Effect.Effect<void, SqlError>;
}

const notBuilt: Did = { _tag: "skipped", code: "not_built", params: {} };
/** Records of a module that isn't built yet: there are none, and nothing writes one. */
export const noRecords = (
  keyOf: OwnedRecords["keyOf"],
  refOf: OwnedRecords["refOf"],
): OwnedRecords => ({
  keyOf,
  refOf,
  record: () => Effect.succeed(undefined),
  keys: () => Effect.succeed([]),
  write: () => Effect.succeed(notBuilt),
});
/** `noRecords` of a record its ref names by an `id`. */
export const noneById = (tag: string): OwnedRecords =>
  noRecords(
    (ref) => String(ref["id"]),
    (id) => ({ _tag: tag, id }),
  );

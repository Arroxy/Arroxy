// What the core's modules pass each other: steps, holds and how a started
// step ends (ARCHITECTURE.md, Modules; ARCHITECTURE.md, Waits).  Contract types appear only
// in the front and where a module builds what the front sends; a hold's or a
// failure's code and params are the contract's, since the front sends them
// as they are.

import type { failures, holds, reworkEnds } from "@arroxy/contract/codes";
import type { Schema } from "effect";

import type { Micros } from "./time.ts";

// The probe; the main output's fetch; each extra's own step: its subtitle
// tracks' fetch, its thumbnail's fetch, SponsorBlock's segments and its lyrics; the
// main output's pass (Media's, when its files need one), and its split
// into chapters (the planner's `split`), which clients see as a pass; one
// `output` step for each of Media's files of their own (subtitle files, the
// thumbnail as JPEG, the description, NFO), named by `StepRef.output`;
// and the delivery (ARCHITECTURE.md, Tasks, "Steps are worked out").  Each
// has an id of its own, which Sites, Media and the Dispatcher key by.  A
// subtitles-only task's main fetch is its `subtitles` step.
export type StepKind =
  | "probe"
  | "fetch"
  | "subtitles"
  | "thumbnail"
  | "segments"
  | "lyrics"
  | "pass"
  | "split"
  | "output"
  | "move"
  | "deliver";
export const stepKinds: ReadonlyArray<StepKind> = [
  "probe",
  "fetch",
  "subtitles",
  "thumbnail",
  "segments",
  "lyrics",
  "pass",
  "split",
  "output",
  "move",
  "deliver",
];
// How the contract names a step: the extras' fetches are fetches, told
// apart by the output they get; Media's files of their own, each its output
// step, and the split into chapters are passes; and a move of its files to
// another folder is a part of their delivery.
export const contractStepOf = (
  k: StepKind,
): {
  readonly kind: "probe" | "fetch" | "segments" | "lyrics" | "pass" | "deliver";
  readonly output?: "subtitles" | "thumbnail";
} =>
  k === "subtitles" || k === "thumbnail"
    ? { kind: "fetch", output: k }
    : k === "output" || k === "split"
      ? { kind: "pass" }
      : k === "move"
        ? { kind: "deliver" }
        : { kind: k };

// A step is worked out, never stored: its task, the epoch it belongs to
// and its kind name it (ARCHITECTURE.md, Tasks, "Steps are worked out").
// `output`: which of Media's outputs an `output` step makes, its key in
// `outputMakers`.
// `on`: the entry a list task's probe step is about (a nested list's walk,
// or an item entry's entry probe); absent, the task's own link.
export interface StepRef {
  readonly task: string;
  readonly epoch: number;
  readonly kind: StepKind;
  readonly output?: string;
  readonly on?: string;
  // A playback's own step, which keeps retries apart from the task's real
  // step of the same kind; `on` then names which playback.
  readonly playing?: true;
}
// The task's own probe, never a list task's step about one of its entries
// (nor the probe of a task a list added: its Sites caller says so).
export const ownProbe = (s: StepRef) => s.kind === "probe" && s.on === undefined;
export const stepId = (s: StepRef) =>
  `${s.task}.${s.epoch}.${s.kind}${s.output === undefined ? "" : `.${s.output}`}${s.playing === true ? ".~play" : ""}${s.on === undefined ? "" : `.${s.on}`}`;

/** The task a step's id names. */
export const taskOfStepId = (id: string) => id.slice(0, id.indexOf("."));

// A step by name: its kind, an `output` step's `output:<key>`.  What Tasks
// loops over, since each output is a step of its own.
export type StepKey = Exclude<StepKind, "output"> | `output:${string}`;
export const refOf = (task: string, epoch: number, name: StepKey): StepRef =>
  name.startsWith("output:")
    ? { task, epoch, kind: "output", output: name.slice("output:".length) }
    : { task, epoch, kind: name as Exclude<StepKind, "output"> };
export const nameOf = (s: StepRef): StepKey =>
  s.kind === "output" ? `output:${s.output}` : (s.kind as Exclude<StepKind, "output">);

// A coded thing as the front sends it: one of the contract's codes, with
// that code's params in their encoded type.  The front puts both on the wire
// as they are, so a param the contract doesn't take must not type-check here:
// brands are type-only, and every param is a string, an int or an enum.  A
// param's filter, such as an `Instant`'s RFC 3339 form or a count's floor,
// isn't a type: its producer keeps it.
type Coded<T extends { readonly [code: string]: { readonly params: Schema.Struct.Fields } }> = {
  readonly [C in keyof T & string]: {
    readonly code: C;
    readonly params: Schema.Struct<T[C]["params"]>["Encoded"];
  };
}[keyof T & string];

// A hold's code with that code's params.
export type HoldReason = Coded<typeof holds>;

export interface Check {
  readonly last: Micros;
  readonly next?: Micros;
  readonly now?: true;
}

// What the module running a step answers when the step can't start or go
// on.  `keys` are event keys only their owner understands; the Dispatcher
// only compares them.
export type Hold = HoldReason & {
  readonly since: Micros;
  readonly until?: Micros;
  // Contract `Hold.check`.
  readonly check?: Check;
  // An owner wakes one once what it names changed.  A step held on these alone
  // speaks for any held on them all: one whose hold says nothing of others
  // names a key of its own too (Dispatcher, "An owed step isn't offered").
  readonly keys: ReadonlyArray<string>;
  readonly startNow: boolean;
  readonly tryNow: boolean;
  // Try now passes it too, but only on the person's yes: it goes out as their
  // account, to which its site is closed (contract `accountOk`).
  readonly tryAsAccount?: true;
  // On a look-up blocked while signed out: its next try goes out signed in if
  // the blocking site's sign-in is always used by then.  Unset where that
  // changes nothing, as for an item that waited signed out before, which stays
  // so, or where a site other than the one asked blocks.
  readonly followsUse?: true;
  // Though Try now passes it, a step held on the same keys gets it again
  // (Dispatcher, "An owed step isn't offered"): Try now readies its own steps without their hold.
  readonly spends?: true;
  // Its owner wakes its keys at `until`, when one step may go, or, without a
  // time, once it is over: any other held on the same keys would get it again
  // (Dispatcher, "a hold that wakes").
  readonly wakes?: true;
  // The line at its site the step waits in, whatever holds it on its way
  // there, by its gate's key (`site-gates.ts`).  What holds the line is never
  // copied here: the Dispatcher asks for it as the hold is read (`lastHold`).
  readonly line?: string;
  // It is the line that holds the step, not something on its way there.
  readonly byLine?: true;
  // Of a look-up that asked its site with one downloader and waits for the turn
  // of its link's next one: it goes on with the turn it took (Dispatcher).
  readonly midway?: true;
  // On a step that keeps failing: it did for long enough that what can do
  // without it waits no more.
  readonly lasting?: true;
};

export type Failed = Coded<typeof failures>;

// Why a rework ended without making its output again, beside any failure.
export type ReworkRefused = Coded<typeof reworkEnds>;

// How a started step ends.
export type Ended<A> =
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "hold"; readonly hold: Hold }
  | { readonly _tag: "gone" }
  | { readonly _tag: "failed"; readonly failure: Failed };

export interface Progress {
  readonly done?: number;
  readonly total?: number;
  readonly unit?: "bytes" | "entries" | "seconds" | "percent";
  readonly rate?: number;
  // When it should end at `rate`, as an RFC 3339 time.
  readonly eta?: string;
  // `total` is an estimate, which moves as the work goes on.
  readonly estimate?: true;
}

// The failure "removed at its site", naming the site (ARCHITECTURE.md,
// Library, "`gone` ends the task").
export const goneAt = (site: string): Failed => ({ code: "gone", params: { site } });

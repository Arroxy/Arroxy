// How large one message to a client gets.  A client can't read a line over
// `MESSAGE_LIMIT` (packages/contract/src/calls.ts), and one it can't read ends its
// session, so whatever a call asks for, a page of records ends early and a
// watch's events split over more messages, both at `MESSAGE_ROOM`.

import { MESSAGE_LIMIT } from "@arroxy/contract/calls";

/** What a page's records or a message's events may take: half the limit, so what goes around them always fits. */
export const MESSAGE_ROOM = MESSAGE_LIMIT / 2;

/** The longest answer that can be sent, less what `effect/rpc` puts around it. */
export const LONGEST = MESSAGE_LIMIT - 4096;
/** What a call whose answer is longer is told. */
export const TOO_LARGE = "The answer is too large to send; ask for less at a time";
/**
 * The longest record, less what a page or a watch says around it, such as
 * its set's actions.  A longer one is left out, as one the contract refuses is.
 */
export const LONGEST_RECORD = MESSAGE_LIMIT - 1024 * 1024;

/** A value's length on the wire, as the limit counts it. */
export const lengthOf = (value: unknown): number => JSON.stringify(value)?.length ?? 0;

/**
 * `values` split into runs of up to `room`, in their order.  A value larger
 * than that is a run of its own.
 */
export const inRuns = <A>(
  values: readonly [A, ...Array<A>],
  room = MESSAGE_ROOM,
): [[A, ...Array<A>], ...Array<[A, ...Array<A>]>] => {
  const [first, ...rest] = values;
  const runs: [[A, ...Array<A>], ...Array<[A, ...Array<A>]>] = [[first]];
  if (rest.length === 0) return runs;
  let held = lengthOf(first);
  for (const value of rest) {
    const length = lengthOf(value);
    if (held + length > room) {
      runs.push([value]);
      held = length;
    } else {
      runs.at(-1)!.push(value);
      held += length;
    }
  }
  return runs;
};

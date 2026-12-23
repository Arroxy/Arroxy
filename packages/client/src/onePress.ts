// A second press of the same button, for any UI.  A person double-clicks out
// of habit, or presses again because nothing seemed to happen, and means one
// thing.  Most calls take that by themselves: a write that names the revision
// it was read at is refused the second time, and one that sets a value sets
// it again.  A call that makes a new record under a key the core makes up
// (`pressOf`) would make two, so a UI sends each through one `onePress`, and
// few buttons need more.
import { refKey } from "./live.ts";

/**
 * Runs `run` for the press `what` names, unless the same press is still
 * unanswered, or was answered and this one is a later click of the same double
 * click: then it settles as that one did and runs nothing.  Any other press
 * after the answer is a new one, however soon it comes, and runs.  A press that
 * rejected, or whose answer `made` says made nothing, counts for nothing once
 * answered, so the next one tries again.
 */
export type OnePress = <T>(
  what: string,
  run: () => Promise<T>,
  made: (answer: T) => boolean,
) => Promise<T>;

/** The window's latest click or key press: a double click's clicks share one `id`, and each after its first is `repeated`. */
export type Latest = { readonly id: number; readonly repeated: boolean };

export const onePress = (latest: () => Latest): OnePress => {
  const held = new Map<
    string,
    { readonly answer: Promise<unknown>; id: number; answered: boolean }
  >();
  return <T>(what: string, run: () => Promise<T>, made: (answer: T) => boolean): Promise<T> => {
    const { id, repeated } = latest();
    for (const [k, h] of held) if (h.answered && !(repeated && h.id === id)) held.delete(k);
    const before = held.get(what);
    if (before !== undefined) {
      // The rest of this press's double click belongs to the same answer.
      before.id = id;
      return before.answer as Promise<T>;
    }
    const answer = run();
    const press = { answer, id, answered: false };
    held.set(what, press);
    answer.then(
      (a) => {
        if (made(a)) press.answered = true;
        else held.delete(what);
      },
      () => void held.delete(what),
    );
    return answer;
  };
};

// The records an edit makes under a key the core makes up when its ref names
// none: the contract's `ProfileNew`, `ProfileGroupNew` and `DeviceNew`.
const keyless = new Set<unknown>(["profile", "profile_group", "device"]);

type Sent = {
  readonly key?: unknown;
  readonly facts?: { readonly lookUp?: unknown };
  readonly dryRun?: unknown;
  readonly batch?: ReadonlyArray<{ readonly ref: object }>;
};

/**
 * Which press a contract call is, where the same call again would make
 * another record: an add with no key, or an edit that makes a profile, a group
 * or a device under none; undefined for any other call.  A look-up is none: it
 * starts nothing, and the next one takes its place.
 */
export const pressOf = (method: string, payload: unknown): string | undefined => {
  const { key, facts, dryRun, batch } = payload as Sent;
  const makes = (ref: object) =>
    Object.keys(ref).length === 1 && keyless.has((ref as { readonly _tag?: unknown })._tag);
  const makesNew =
    method === "add"
      ? key === undefined && facts?.lookUp !== true
      : method === "edit" && dryRun !== true && batch?.some((i) => makes(i.ref)) === true;
  return makesNew ? refKey([method, payload]) : undefined;
};

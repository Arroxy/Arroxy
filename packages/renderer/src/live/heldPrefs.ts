// A window's changes to its device's preferences, each sent as an edit of
// the device record. A change made before the window has that record, as
// while the core's first snapshot is on its way, is held, merged with any
// later one, and sent once the record arrives, so none is lost.
import { shared } from "../lib/shared";
import type { Unsaved } from "../store";

/** The device record a change is an edit of. */
export type DeviceAt = { readonly ref: unknown; readonly revision: string };

/** What a change may say of its refusal: true when it showed it itself, so no toast does. */
export type Refused = { readonly refused?: (why: Unsaved) => boolean };

type Patch = Readonly<Record<string, unknown>>;
// A change on its way; `from`, once it is answered, is the revision the
// device record holds it from.
type Going = { readonly patch: Patch; from?: number };

/**
 * `change` sends a patch for the device record `device` reads as it runs,
 * or holds it while there is none; `arrived`, called on each change of
 * the window's records, sends what is held once there is one. A held
 * change is sent without its `o`: its caller has moved on, so its refusal
 * shows as any other.
 *
 * `send` settles, never fails, with the revision the record holds the change
 * from, or undefined where it wasn't saved. `pending` is every change to one
 * of `shown` that the record doesn't hold yet, the later over the earlier: each
 * stays until the record has reached its revision, or it wasn't saved. It says
 * nothing of any other, as what it says draws the whole window again.
 */
export const heldPrefs = (
  device: () => DeviceAt | undefined,
  send: (device: DeviceAt, patch: Patch, o?: Refused) => Promise<number | undefined>,
  shown: ReadonlyArray<string>,
) => {
  let held: Patch | undefined;
  let going: ReadonlyArray<Going> = [];
  const pending = shared<Patch>({});
  const tell = () => {
    const all = Object.assign({}, ...going.map((g) => g.patch), held) as Patch;
    const next = Object.fromEntries(shown.filter((k) => k in all).map((k) => [k, all[k]]));
    const was = pending.get();
    if (shown.some((k) => k in next !== k in was || next[k] !== was[k])) pending.set(next);
  };
  const settle = () => {
    const at = Number(device()?.revision ?? 0);
    const left = going.filter((g) => g.from === undefined || g.from > at);
    if (left.length === going.length) return;
    going = left;
    tell();
  };
  const go = (d: DeviceAt, patch: Patch, o?: Refused) => {
    const one: Going = { patch };
    going = [...going, one];
    held = undefined;
    tell();
    void send(d, patch, o).then((from) => {
      one.from = from ?? 0;
      settle();
    });
  };
  return {
    pending,
    change: (patch: Patch, o?: Refused) => {
      const d = device();
      if (d === undefined) {
        held = { ...held, ...patch };
        tell();
      } else go(d, { ...held, ...patch }, held === undefined ? o : undefined);
    },
    arrived: () => {
      const d = device();
      if (d !== undefined && held !== undefined) go(d, held);
      settle();
    },
  };
};

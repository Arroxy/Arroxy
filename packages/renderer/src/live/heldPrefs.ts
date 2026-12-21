// A window's changes to its device's preferences, each sent as an edit of
// the device record. A change made before the window has that record, as
// while the core's first snapshot is on its way, is held, merged with any
// later one, and sent once the record arrives, so none is lost.
import type { Unsaved } from "../store";

/** The device record a change is an edit of. */
export type DeviceAt = { readonly ref: unknown; readonly revision: string };

/** What a change may say of its refusal: true when it showed it itself, so no toast does. */
export type Refused = { readonly refused?: (why: Unsaved) => boolean };

/**
 * `change` sends a patch for the device record `device` reads as it runs,
 * or holds it while there is none; `arrived`, called on each change of
 * the window's records, sends what is held once there is one. A held
 * change is sent without its `o`: its caller has moved on, so its refusal
 * shows as any other.
 */
export const heldPrefs = (
  device: () => DeviceAt | undefined,
  send: (device: DeviceAt, patch: Record<string, unknown>, o?: Refused) => void,
) => {
  let held: Record<string, unknown> | undefined;
  return {
    change: (patch: Record<string, unknown>, o?: Refused) => {
      const d = device();
      if (d === undefined) {
        held = { ...held, ...patch };
        return;
      }
      const merged = { ...held, ...patch };
      const own = held === undefined ? o : undefined;
      held = undefined;
      send(d, merged, own);
    },
    arrived: () => {
      const d = device();
      if (d === undefined || held === undefined) return;
      const patch = held;
      held = undefined;
      send(d, patch);
    },
  };
};

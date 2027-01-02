// Wakes the background for what still waits once the browser stopped it.
//
// Callers can rely on:
// - **Each part hears its own alarm alone,** and sets or stops no other's.
// - **One set before the background stopped rings in its next life,** where its part
//   asks for it (`of`) as that begins.

import type { Browser } from "../browser.ts";

/** Who wakes: a Stop that Arroxy is still to hear (signins.ts), and a big file that two have (takeover.ts). */
type Name = "signInsStop" | "taking";

export const makeAlarms = (alarms: Browser["alarms"]) => {
  const parts = new Map<string, () => void>();
  alarms.onAlarm.addListener((a) => parts.get(a.name)?.());
  return {
    /** The alarm of one part, which does `does` as it rings; setting it again is setting it anew. */
    of: (name: Name, does: () => void) => {
      parts.set(name, does);
      return {
        in: (minutes: number) => void alarms.create(name, { delayInMinutes: minutes }),
        every: (minutes: number) => void alarms.create(name, { periodInMinutes: minutes }),
        stop: () => void alarms.clear(name),
      };
    },
  };
};
export type Alarms = ReturnType<typeof makeAlarms>;

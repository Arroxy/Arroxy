// How fast each torrent went over the last minutes, for the graph in its details.  Kept
// while Arroxy runs, and stored nowhere.

/** What one sample stands for, in ms. */
export const EVERY = 2_000;
// Ten minutes.
const MOST = 300;
// Nobody tells what stays the same, so for so long a speed is taken to go on.
const CARRIED = 3;

/** The oldest first, the last one now; bytes a second. */
export interface SpeedsNow {
  readonly every: number;
  readonly down: ReadonlyArray<number>;
  readonly up: ReadonlyArray<number>;
}
interface Held {
  slot: number; // the last sample's time
  told: number; // that of the last one that was told
  count: number;
  // As long as they ever get, the newest last.
  readonly down: Uint32Array;
  readonly up: Uint32Array;
}

export const makeSpeeds = () => {
  const held = new Map<string, Held>();
  // Brings it up to `slot`: what it did last goes on for a moment, then it stood still.
  const until = (of: Held, slot: number) => {
    const gap = Math.min(slot - of.slot, MOST);
    // Also back, as a computer's clock may be set, or nothing came in until it had caught up.
    if (gap <= 0) of.told = Math.min(of.told, slot);
    of.slot = slot;
    if (gap <= 0) return;
    for (const line of [of.down, of.up]) {
      const last = line[MOST - 1]!;
      line.copyWithin(0, gap);
      for (let n = 0; n < gap; n++)
        line[MOST - gap + n] = slot - gap + 1 + n - of.told <= CARRIED ? last : 0;
    }
    of.count = Math.min(MOST, of.count + gap);
  };
  const slotOf = (at: number) => Math.floor(at / EVERY);
  return {
    /** What a torrent does at `at`, in ms; the last word of a sample's time stands. */
    add: (id: string, at: number, down: number, up: number): void => {
      const slot = slotOf(at);
      let of = held.get(id);
      if (of === undefined) {
        // One that has done nothing yet takes no room: thousands may only be there to share.
        if (down === 0 && up === 0) return;
        const [d, u] = [new Uint32Array(MOST), new Uint32Array(MOST)];
        of = { slot: slot - 1, told: slot - 1, count: 0, down: d, up: u };
        held.set(id, of);
      }
      until(of, slot);
      of.told = slot;
      of.down[MOST - 1] = down;
      of.up[MOST - 1] = up;
    },
    /** None of one that did nothing for so long, or since Arroxy started. */
    of: (id: string, at: number): SpeedsNow | undefined => {
      const of = held.get(id);
      if (of === undefined) return undefined;
      until(of, slotOf(at));
      const lines = { down: of.down.slice(MOST - of.count), up: of.up.slice(MOST - of.count) };
      if ([...lines.down, ...lines.up].every((n) => n === 0)) {
        held.delete(id);
        return undefined;
      }
      return { every: EVERY, down: [...lines.down], up: [...lines.up] };
    },
    forget: (id: string): void => void held.delete(id),
  };
};
